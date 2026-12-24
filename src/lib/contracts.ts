import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import type { ContractStatus, Prisma } from "@/generated/prisma/client";
import { anyApprover, approvesByRule, formatDate, formatMoney } from "@/lib/po";
import { moduleOn } from "@/lib/modules";

export const CONTRACT_STATUSES = ["DRAFT", "NEGOTIATION", "AGREED", "PENDING_APPROVAL", "REJECTED", "APPROVED", "SIGNING", "ACTIVE", "ENDED", "TERMINATED"] as const;
export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  DRAFT: "Draft", NEGOTIATION: "In negotiation", AGREED: "Agreed, ready for approval", PENDING_APPROVAL: "In approval", REJECTED: "Rejected",
  APPROVED: "Approved, ready to sign", SIGNING: "Out for signature", ACTIVE: "Active", ENDED: "Ended", TERMINATED: "Terminated",
};
export const CONTRACT_STATUS_STYLE: Record<ContractStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700", PENDING_APPROVAL: "bg-amber-50 text-amber-800", REJECTED: "bg-red-50 text-red-700",
  NEGOTIATION: "bg-violet-50 text-violet-700", AGREED: "bg-teal-50 text-teal-700", APPROVED: "bg-blue-50 text-blue-700", SIGNING: "bg-indigo-50 text-indigo-700",
  ACTIVE: "bg-green-50 text-green-700", ENDED: "bg-slate-100 text-slate-500", TERMINATED: "bg-slate-100 text-slate-500",
};
// The main path a contract follows, for the progress bar.
export const CONTRACT_STAGES = [
  { key: "draft", label: "Draft", statuses: ["DRAFT", "REJECTED"] },
  { key: "negotiation", label: "Negotiation", statuses: ["NEGOTIATION"] },
  { key: "agreed", label: "Agreed", statuses: ["AGREED"] },
  { key: "approval", label: "Approval", statuses: ["PENDING_APPROVAL"] },
  { key: "signature", label: "Signature", statuses: ["APPROVED", "SIGNING"] },
  { key: "active", label: "Active", statuses: ["ACTIVE", "ENDED", "TERMINATED"] },
] as const;

export const DEFAULT_CONTRACT_TYPES = [
  "NDA", "Terms and conditions", "Master supply agreement", "Division supply agreement", "Service level agreement (SLA)",
  "Employment contract", "End-user license agreement (EULA)", "Rental agreement", "Lease agreement", "Other",
];

export const SUGGESTED_CATEGORIES = [
  "Facilities", "Insurance", "IT", "Legal", "Recruitment", "Maintenance", "Cars", "Management consulting", "Hardware",
  "Software", "Raw material", "Label", "Capital equipment", "Hotel", "Flight",
];

export const canViewContracts = (u: CurrentUser) => hasPermission(u, "contract.read") || hasPermission(u, "contract.manage");
// One contract: also for Finance when a contract is sent to them for approval (see contractVisibleWhere).
export const canOpenContract = (u: CurrentUser) => canViewContracts(u) || (moduleOn(u.tenant, "contracts") && approvesByRule(u));
export const canManageContracts = (u: CurrentUser, companyId?: string) => hasPermission(u, "contract.manage", companyId);
// Contracts still being prepared (draft, negotiation, agreed) are only for the people who manage contracts
// and the contract's own owners. Approvers and viewers see them once they go for approval.
export const PREPARING_STATUSES = ["DRAFT", "NEGOTIATION", "AGREED"] as const;
// Approvers (Manager, Director, Legal) who may not read everything see only the contracts sent to them for approval.
export async function contractVisibleWhere(u: CurrentUser) {
  if (canManageContracts(u)) return {};
  const mine = [{ ownerId: u.id }, { businessOwnerId: u.id }];
  if (!hasPermission(u, "request.read.all")) {
    const { db } = await import("@/lib/db");
    const roleIds = u.memberships.map((m) => m.roleId);
    const tasks = await db.approvalTask.findMany({
      where: { tenantId: u.tenantId, docType: "CONTRACT", OR: [{ decidedById: u.id }, { userId: u.id }, { roleId: { in: roleIds } }, ...anyApprover(u)] },
      select: { docId: true },
    });
    return { OR: [{ id: { in: [...new Set(tasks.map((t) => t.docId))] }, status: { notIn: [...PREPARING_STATUSES] } }, ...mine] };
  }
  return { OR: [{ status: { notIn: [...PREPARING_STATUSES] } }, ...mine] };
}

// The tenant's contract types; the default list is added the first time.
export async function getContractTypes(tenantId: string, all = false) {
  if (!(await db.contractType.count({ where: { tenantId } }))) {
    await db.contractType.createMany({ data: DEFAULT_CONTRACT_TYPES.map((name, i) => ({ tenantId, name, sortOrder: i })), skipDuplicates: true });
  }
  return db.contractType.findMany({ where: { tenantId, ...(all ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

export async function nextContractNumber(tx: Prisma.TransactionClient, companyId: string) {
  const c = await tx.company.update({ where: { id: companyId }, data: { nextContractNumber: { increment: 1 } } });
  return `C-${String(c.nextContractNumber - 1).padStart(6, "0")}`;
}

const optText = (max = 200) => z.string().trim().max(max).transform((v) => v || null);
const optDate = z.string().trim().transform((v, ctx) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) { ctx.addIssue({ code: "custom", message: `Invalid date: ${v}` }); return z.NEVER; }
  return d;
});
const money = (label: string) => z.string().trim().transform((v, ctx) => {
  const n = v ? Number(v.replace(/,/g, "")) : 0;
  if (!Number.isFinite(n) || n < 0) { ctx.addIssue({ code: "custom", message: `${label} must be a positive number` }); return z.NEVER; }
  return n;
});

export const contractSchema = z.object({
  companyId: z.string().min(1, "Choose a company"),
  name: z.string().trim().min(1, "Contract name is required").max(200),
  typeId: optText(50),
  supplierId: z.string().min(1, "Choose a supplier"),
  categoryId: optText(50),
  ownerId: z.string().min(1, "Choose the contract owner"),
  businessOwnerId: optText(50),
  departmentId: optText(50),
  parentId: optText(50),
  internalRef: optText(60),
  description: optText(5000),
  currencyCode: z.string().length(3, "Choose a currency"),
  totalValue: money("Total value"),
  annualValue: money("Annual value"),
  startDate: optDate,
  endDate: optDate,
  evergreen: z.boolean(),
  autoRenew: z.boolean(),
  paymentTermId: optText(50),
  incoterm: z.string().trim().max(3).transform((v) => v.toUpperCase() || null),
  incotermPlace: optText(100),
  noticeDays: z.string().trim().transform((v, ctx) => {
    if (!v) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 3650) { ctx.addIssue({ code: "custom", message: "Notice period: whole days, 0–3650" }); return z.NEVER; }
    return n;
  }),
}).superRefine((c, ctx) => {
  if (c.startDate && c.endDate && c.endDate <= c.startDate) ctx.addIssue({ code: "custom", message: "End date must be after the start date", path: ["endDate"] });
  if (c.evergreen && c.endDate) ctx.addIssue({ code: "custom", message: "An evergreen contract has no end date: clear the end date or untick evergreen", path: ["endDate"] });
});

// Last day to give notice (cancel) before the end date.
export function noticeDeadline(c: { endDate: Date | null; noticeDays: number | null }) {
  if (!c.endDate) return null;
  return new Date(c.endDate.getTime() - (c.noticeDays ?? 0) * 86_400_000);
}

// Contract value falling in a calendar year: annual value × share of the year the contract runs.
// No annual value → total value spread evenly over the contract term.
export function valueInYear(c: { annualValue: unknown; totalValue: unknown; startDate: Date | null; endDate: Date | null; evergreen: boolean }, year: number) {
  const ys = Date.UTC(year, 0, 1), ye = Date.UTC(year + 1, 0, 1);
  const start = c.startDate?.getTime() ?? ys;
  const end = c.endDate ? c.endDate.getTime() + 86_400_000 : c.evergreen || !c.startDate ? ye : start + 365 * 86_400_000;
  const overlap = Math.max(0, Math.min(end, ye) - Math.max(start, ys));
  if (!overlap) return 0;
  const annual = Number(c.annualValue);
  if (annual > 0) return (annual * overlap) / (ye - ys);
  const total = Number(c.totalValue);
  return end > start ? (total * overlap) / (end - start) : 0;
}

// Fills {Placeholders} in template text from a contract.
export function fillTemplate(body: string, vals: Record<string, string>) {
  return body.replace(/\{([^{}]+)\}/g, (m, key: string) => vals[key.trim().toLowerCase()] ?? m);
}
export const PLACEHOLDERS = ["Supplier", "Supplier address", "Company", "Contract name", "Contract number", "Contract type", "Category", "Effective date", "Start date", "End date", "Value", "Annual value", "Currency", "Payment terms", "Incoterm", "Notice days", "Owner", "Today"];

// Whole days from now until a date (negative = past).
export const daysUntil = (d: Date) => Math.ceil((d.getTime() - Date.now()) / 86_400_000);
export const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000);

// ---- Contract terms: the {Terms} a template asks for, filled in on each contract ----
export const TERM_TYPES = { text: "Text", number: "Number", date: "Date", list: "Choice list", longtext: "Long text" } as const;
export type TermType = keyof typeof TERM_TYPES;
export type TermDef = { label: string; type: TermType; help?: string; required: boolean; options?: string[] };
export const termKey = (label: string) => label.trim().toLowerCase();
const BUILT_IN = new Set(PLACEHOLDERS.map(termKey));

// The {Terms} used in a template body (built-in placeholders excluded), keeping saved settings.
export function termsFromBody(body: string, saved: unknown): TermDef[] {
  const old = new Map(asTermDefs(saved).map((t) => [termKey(t.label), t]));
  const seen = new Set<string>();
  const out: TermDef[] = [];
  for (const m of body.matchAll(/\{([^{}\n]{1,80})\}/g)) {
    const label = m[1].trim(), k = termKey(label);
    if (!label || BUILT_IN.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(old.get(k) ?? { label, type: "text", required: true });
  }
  return out;
}
export function asTermDefs(v: unknown): TermDef[] {
  if (!Array.isArray(v)) return [];
  return v.filter((t) => t && typeof t === "object" && typeof t.label === "string").map((t) => ({
    label: String(t.label), type: (t.type in TERM_TYPES ? t.type : "text") as TermType, help: t.help ? String(t.help) : undefined,
    required: t.required !== false, options: Array.isArray(t.options) ? t.options.map(String) : undefined,
  }));
}
export const asTermValues = (v: unknown): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x ?? "")])) : {};

// What still blocks "Submit for approval".
export function approvalReadiness(c: {
  typeId: string | null; currencyCode: string; startDate: Date | null; endDate: Date | null; evergreen: boolean; totalValue: unknown; annualValue: unknown;
  status: ContractStatus; agreedVersionNo: number | null; supplierAgreedAt: Date | null; buyerAgreedAt: Date | null;
}, o: { versions: number; latestVersion: number | null; terms: TermDef[]; values: Record<string, string>; openClauses?: string[] }) {
  const missingTerms = o.terms.filter((t) => t.required && !o.values[termKey(t.label)]?.trim()).map((t) => t.label);
  const agreed = !!(c.supplierAgreedAt && c.buyerAgreedAt && c.agreedVersionNo && c.agreedVersionNo === o.latestVersion);
  return [
    { label: "Contract type chosen", ok: !!c.typeId },
    { label: "Start date and end date (or evergreen)", ok: !!c.startDate && (!!c.endDate || c.evergreen) },
    { label: "Contract value (total or per year)", ok: Number(c.totalValue) > 0 || Number(c.annualValue) > 0 },
    { label: "Contract document added", ok: o.versions > 0 },
    { label: missingTerms.length ? `Contract variables filled in (missing: ${missingTerms.slice(0, 4).join(", ")}${missingTerms.length > 4 ? "…" : ""})` : "Contract terms filled in", ok: !missingTerms.length },
    ...(o.openClauses?.length ? [{ label: `Clauses accepted (open: ${o.openClauses.slice(0, 3).join(", ")}${o.openClauses.length > 3 ? "…" : ""})`, ok: false }] : []),
    { label: c.supplierAgreedAt && !agreed ? "Both sides agree the latest version (a newer version came in after agreement)" : "Supplier and your company agree the final version", ok: agreed },
  ];
}

// Checklist of what must be done before approval.
export async function contractReadiness(id: string) {
  const c = await db.contract.findUniqueOrThrow({ where: { id }, include: { template: true } });
  const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" }, select: { versionNo: true } });
  const versions = await db.contractVersion.count({ where: { contractId: id } });
  const open = await db.contractClauseReview.findMany({ where: { contractId: id, status: { in: ["ours", "theirs"] } }, select: { title: true } });
  const latestText = (await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" }, select: { text: true } }))?.text;
  const { contractTermDefs } = await import("@/lib/clauses");
  return approvalReadiness(c, { versions, latestVersion: latest?.versionNo ?? null, terms: await contractTermDefs(c, latestText), values: asTermValues(c.terms), openClauses: open.map((x) => x.title) });
}


export function termValuesForText(defs: TermDef[], vals: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const d of defs) {
    const v = vals[termKey(d.label)]?.trim();
    if (v) out[termKey(d.label)] = d.type === "date" ? formatDate(new Date(v)) : v;
    else if (!d.required) out[termKey(d.label)] = "—"; // optional and empty: no {braces} left in the document
  }
  return out;
}

type FullContract = Prisma.ContractGetPayload<{ include: { supplier: true; company: true; owner: true } }> & { type?: { name: string } | null; category?: { name: string } | null; paymentTerm?: { name: string } | null };
export function builtInValues(c: FullContract) {
  const addr = [c.supplier.addressLine1, c.supplier.city, c.supplier.countryCode].filter(Boolean).join(", ");
  return {
    supplier: c.supplier.name, "supplier address": addr, company: c.company.legalName || c.company.name, "contract name": c.name,
    "contract number": c.number, "start date": formatDate(c.startDate), "end date": c.evergreen ? "no fixed end date" : formatDate(c.endDate),
    value: formatMoney(c.totalValue, c.currencyCode), "annual value": formatMoney(c.annualValue, c.currencyCode), currency: c.currencyCode,
    "notice days": c.noticeDays == null ? "" : String(c.noticeDays), owner: c.owner.name, today: formatDate(new Date()),
    "contract type": c.type?.name ?? "", category: c.category?.name ?? "", "effective date": formatDate(c.startDate),
    "payment terms": c.paymentTerm?.name ?? "", incoterm: c.incoterm ? `${c.incoterm}${c.incotermPlace ? ` ${c.incotermPlace}` : ""}` : "",
  } as Record<string, string>;
}


// Clause headings ("# 1. Scope") of a contract text.
// Split contract text into the part before the first heading and its "# " sections, and join it back (renumbering "N. ").
export function splitSections(text: string) {
  const lines = text.split("\n"); const pre: string[] = []; const sections: { title: string; body: string }[] = [];
  for (const l of lines) {
    if (/^#{1,3} /.test(l)) sections.push({ title: l.replace(/^#+ /, "").trim(), body: "" });
    else if (sections.length) sections[sections.length - 1].body += (sections[sections.length - 1].body ? "\n" : "") + l;
    else pre.push(l);
  }
  return { pre: pre.join("\n").trim(), sections: sections.map((x) => ({ ...x, body: x.body.trim() })) };
}
export function joinSections(pre: string, sections: { title: string; body: string }[]) {
  const numbered = sections.every((x) => /^\d+\.\s/.test(x.title));
  const parts = sections.map((x, i) => `# ${numbered ? x.title.replace(/^\d+\.\s*/, `${i + 1}. `) : x.title}\n${x.body}`);
  return [pre, ...parts].filter((x) => x.trim()).join("\n\n");
}
export const clauseTitles = (text: string | null | undefined) => (text ?? "").split("\n").filter((l) => /^#{1,3} /.test(l)).map((l) => l.replace(/^#+ /, "").trim());
export const CLAUSE_STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "Not reviewed", cls: "bg-slate-100 text-slate-600" },
  agreed: { label: "✓ Agreed", cls: "bg-green-50 text-green-700" },
  ours: { label: "Needs our acceptance", cls: "bg-orange-50 text-orange-700" },
  theirs: { label: "Needs supplier's acceptance", cls: "bg-violet-50 text-violet-700" },
};
