import "server-only";
import { db } from "@/lib/db";
import { taxIdName } from "@/lib/tax";
import { ALLOWED_CONTRACT_FILES, textFromFile } from "@/lib/contract-files";
import { formatDate } from "@/lib/dates";

export async function addVersion(contractId: string, v: { source: string; byName: string; byUserId?: string | null; note?: string | null; file?: File | null; text?: string | null }) {
  let data: Uint8Array<ArrayBuffer> | null = null, text = v.text ?? null, fileName: string | null = null, mime: string | null = null, size: number | null = null;
  if (v.file) {
    data = new Uint8Array(await v.file.arrayBuffer());
    const buf = Buffer.from(data); fileName = v.file.name.slice(0, 200); mime = v.file.type || "application/octet-stream"; size = v.file.size;
    text = await textFromFile(v.file.name, buf).catch(() => null);
  }
  for (let i = 0; i < 3; i++) {
    const last = await db.contractVersion.findFirst({ where: { contractId }, orderBy: { versionNo: "desc" }, select: { versionNo: true } });
    try {
      return await db.contractVersion.create({ data: { contractId, versionNo: (last?.versionNo ?? 0) + 1, source: v.source, fileName, mime, size, data, text, note: v.note ?? null, byName: v.byName, byUserId: v.byUserId ?? null } });
    } catch (e) {
      if (!(typeof e === "object" && e && "code" in e && e.code === "P2002")) throw e;
    }
  }
  throw new Error("Could not save the version, please try again.");
}

export function checkContractFile(f: FormDataEntryValue | null): File | string {
  if (!(f instanceof File) || !f.size) return "Choose a file.";
  if (!ALLOWED_CONTRACT_FILES.test(f.name)) return "Upload a Word (.docx), PDF or text file. Old .doc files: save as .docx first.";
  if (f.size > 20 * 1024 * 1024) return "The file is larger than 20 MB.";
  return f;
}


// File to download for a version: the uploaded file, or a Word file made from template text.
// mode: "pdf" gives a PDF; "locked"/"tracked" give a protected Word file.
export async function versionDownload(v: { contractId?: string; source?: string; versionNo: number; createdAt?: Date; data: Uint8Array | null; mime: string | null; fileName: string | null; text: string | null }, c: { id?: string; number: string; name: string }, mode: string = "edit") {
  const { fileResponse } = await import("@/lib/files");
  const { textToDocx, textToPdf, protectDocx, DOCX_MIME } = await import("@/lib/contract-files");
  const safe = `${c.number} ${c.name}`.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 80);
  const isPdf = !!v.fileName && /\.pdf$/i.test(v.fileName);
  const isDocx = !!v.fileName && /\.docx$/i.test(v.fileName);
  const cid = c.id ?? v.contractId;
  if (cid && v.text && !v.fileName) v = { ...v, text: await filledText(cid, v.text) };
  if (mode === "pdf" || isPdf) {
    if (isPdf && v.data) return fileResponse({ data: v.data, mime: "application/pdf", fileName: v.fileName! });
    return fileResponse({ data: await textToPdf(c.name, v.text ?? "", { subtitle: `${c.number} · version ${v.versionNo}`, head: (c.id ?? v.contractId) ? await contractPdfDetails((c.id ?? v.contractId)!, v.versionNo, v.createdAt) : undefined }), mime: "application/pdf", fileName: `${safe} v${v.versionNo}.pdf` });
  }
  if (v.data && v.fileName && !isDocx) return fileResponse({ data: v.data, mime: v.mime ?? "application/octet-stream", fileName: v.fileName });
  let docx: Uint8Array = isDocx && v.data ? v.data : await textToDocx(c.name, v.text ?? "", (c.id ?? v.contractId) ? await contractPdfDetails((c.id ?? v.contractId)!, v.versionNo, v.createdAt) : undefined);
  if (mode === "locked" || mode === "tracked") docx = await protectDocx(docx, mode);
  return fileResponse({ data: docx, mime: DOCX_MIME, fileName: isDocx ? v.fileName! : `${safe} v${v.versionNo}.docx` });
}

// Letterhead, parties and key details for contract PDFs (like the PO print).
export async function contractPdfDetails(contractId: string, versionNo: number, date?: Date): Promise<import("@/lib/contract-files").PdfHead | undefined> {
  const c = await db.contract.findUnique({ where: { id: contractId }, include: { company: true, supplier: { include: { contacts: true } }, type: true, category: true, paymentTerm: true, owner: true, termsTemplate: true } });
  if (!c) return undefined;
  const tcBody = (c.termsText ?? c.termsTemplate?.body ?? "").trim();
  const co = c.company, su = c.supplier;
  const cityLine = (x: { postalCode?: string | null; city?: string | null }) => [x.postalCode, x.city].filter(Boolean).join(" ");
  const money = (v: unknown) => Number(v) ? `${c.currencyCode} ${Number(v).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "";
  const contact = su.contacts.find((x) => x.isPrimary) ?? su.contacts[0];
  const clean = (xs: (string | null | undefined)[]) => xs.filter((v): v is string => !!v && !!v.trim());
  const details: [string, string][] = [
    ["Contract type", c.type?.name ?? ""],
    ["Category", c.category ? `${c.category.code} ${c.category.name}`.trim() : ""],
    ["Effective date", formatDate(c.startDate)],
    ["End date", c.evergreen ? "No end date (evergreen)" : formatDate(c.endDate)],
    ["Total value", money(c.totalValue)],
    ["Annual value", money(c.annualValue)],
    ["Payment terms", c.paymentTerm?.name ?? ""],
    ["Incoterm", c.incoterm ? `${c.incoterm}${c.incotermPlace ? ` ${c.incotermPlace}` : ""}` : ""],
  ];
  const buyerName = co.legalName || co.name;
  return {
    company: {
      name: buyerName,
      lines: clean([[co.addressLine1, co.addressLine2, cityLine(co), co.countryCode].filter(Boolean).join(", "), [co.phone && `Tel ${co.phone}`, co.email, co.website].filter(Boolean).join(" · "), [co.vatNumber && `${taxIdName(co.countryCode)} ${co.vatNumber}`, co.companyRegNo && `Reg. no. ${co.companyRegNo}`].filter(Boolean).join(" · ")]),
      logo: co.logo && co.logoMime ? { data: co.logo, mime: co.logoMime } : null,
    },
    ref: { number: c.number, version: versionNo, date: formatDate(date ?? new Date()) },
    typeLabel: c.type?.name,
    parties: [
      { label: "Buyer:", lines: clean([buyerName, co.addressLine1, co.addressLine2, cityLine(co), co.countryCode, co.vatNumber && `${taxIdName(co.countryCode)} ${co.vatNumber}`, `Contact: ${c.owner.name}${c.owner.email ? `, ${c.owner.email}` : ""}`, `(hereinafter "Buyer")`]) },
      { label: "and Supplier:", lines: clean([su.name, su.addressLine1, su.addressLine2, cityLine(su), su.countryCode, su.vatNumber && `${taxIdName(su.countryCode ?? "")} ${su.vatNumber}`, contact && `Contact: ${contact.name}${contact.email ? `, ${contact.email}` : ""}`, `(hereinafter "Supplier")`]) },
    ],
    details: details.filter(([, v]) => v),
    signSides: [{ label: "Buyer", name: buyerName }, { label: "Supplier", name: su.name }],
    appendix: tcBody ? { title: "Appendix: Terms and Conditions", body: tcBody } : undefined,
  };
}

// Our own generated text (template or library clauses) keeps {Terms} until output: fill them with the current answers.
export async function filledText(contractId: string, text: string) {
  if (!/\{[^{}]+\}/.test(text)) return text;
  const { builtInValues, termValuesForText, fillTemplate, asTermValues } = await import("@/lib/contracts");
  const { contractTermDefs } = await import("@/lib/clauses");
  const c = await db.contract.findUnique({ where: { id: contractId }, include: { supplier: true, company: true, owner: true, template: true, type: true, category: true, paymentTerm: true } });
  if (!c) return text;
  const norm = text.replace(/\{([^{}]{1,120})\}/g, (_m, k: string) => `{${k.replace(/\s+/g, " ").trim()}}`);
  return fillTemplate(norm, { ...termValuesForText(await contractTermDefs(c, norm), asTermValues(c.terms)), ...builtInValues(c) });
}
