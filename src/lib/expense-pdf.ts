import "server-only";
import { db } from "@/lib/db";
import { describe, toPay } from "@/lib/expenses";
import { CLAIM_STATUS, fullDate, PAID_WITH, readVat, unitLabel } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";

// A claim as PDF: the summary first, then every receipt.
export async function claimPdf(id: string): Promise<Buffer> {
  const c = await db.expenseClaim.findUniqueOrThrow({
    where: { id }, include: { user: true, company: true, department: true, expenses: { include: { type: true, trip: true, costCentre: true, file: true }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }] } },
  });
  const last = await db.approvalTask.findFirst({ where: { docType: "EXPENSE", docId: id }, orderBy: { round: "desc" } });
  const tasks = last ? await db.approvalTask.findMany({ where: { docType: "EXPENSE", docId: id, round: last.round, status: { in: ["APPROVED", "REJECTED"] } }, orderBy: { stepNo: "asc" } }) : [];
  const names = new Map((await db.user.findMany({ where: { id: { in: tasks.flatMap((t) => (t.decidedById ? [t.decidedById] : [])) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  const { PDFDocument, rgb } = await import("pdf-lib");
  const fontkit = (await import("@pdf-lib/fontkit")).default;
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [font, bold] = await Promise.all(["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"].map(async (f) => pdf.embedFont(await readFile(path.join(process.cwd(), "assets", "fonts", f)), { subset: true })));
  const W = 595, H = 842, M = 44, ink = rgb(0.06, 0.09, 0.16), grey = rgb(0.39, 0.45, 0.55), rule = rgb(0.89, 0.91, 0.94), amber = rgb(0.57, 0.25, 0.05);
  pdf.setTitle(`${c.number} ${c.title}`);
  let page = pdf.addPage([W, H]), y = H - M;
  const money = (v: unknown, cur = c.currencyCode) => formatMoney(v, cur);
  const cut = (t: string, w: number, size: number, f = font) => { let out = t; while (out && f.widthOfTextAtSize(out, size) > w) out = out.slice(0, -1); return out === t ? t : `${out.slice(0, -1)}…`; };
  const put = (t: string, x: number, size = 9, f = font, color = ink, w = W - 2 * M) => page.drawText(cut(t.replace(/\s+/g, " "), w, size, f), { x, y: y - size, size, font: f, color });
  const right = (t: string, size = 9, f = font, color = ink) => page.drawText(t, { x: W - M - f.widthOfTextAtSize(t, size), y: y - size, size, font: f, color });
  const room = (h: number) => { if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const line = () => page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.7, color: rule });

  put(c.company.name, M, 9, font, grey); right(c.number, 9, font, grey); y -= 18;
  put(c.title, M, 18, bold); y -= 30;
  const facts: [string, string][] = [
    ["Employee", `${c.user.name}${c.user.employeeNumber ? ` (no. ${c.user.employeeNumber})` : ""}${c.department ? `, ${c.department.name}` : ""}`],
    ["Sent", c.submittedAt ? fullDate(c.submittedAt) : "–"],
    ["Status", c.status === "PAID" && !c.paidOn ? "Approved, nothing to pay back" : CLAIM_STATUS[c.status]],
    ...(c.status === "APPROVED" && c.dueOn ? [["Payment on", fullDate(c.dueOn)] as [string, string]] : []),
    ...(c.paidOn ? [["Paid on", fullDate(c.paidOn)] as [string, string]] : []),
    ...(c.autoApproved ? [["Approval", "Approved automatically (small claim without warnings)"] as [string, string]] : tasks.map((t) => [t.status === "APPROVED" ? "Approved by" : "Rejected by", `${names.get(t.decidedById ?? "") ?? t.label}${t.decidedAt ? `, ${fullDate(t.decidedAt)}` : ""}${t.comment ? `: ${t.comment}` : ""}`] as [string, string])),
  ];
  for (const [k, v] of facts) { put(k, M, 9, font, grey); put(v, M + 90, 9, font, ink, W - 2 * M - 90); y -= 15; }
  y -= 10;
  c.expenses.forEach((e, i) => {
    const info = [e.type?.name, e.spentOn && fullDate(e.spentOn), e.type?.isDistance ? `${Number(e.distance)} ${unitLabel(e.distanceUnit)} × ${Number(e.distanceRate)}` : PAID_WITH.find((p) => p.key === e.paidWith)!.short, e.trip?.title, e.costCentre && `Cost centre ${e.costCentre.code}`, e.projectNo && `Project ${e.projectNo}`].filter(Boolean).join(" · ");
    const vat = readVat(e.vat), foreign = e.currencyCode !== c.currencyCode || Number(e.privateAmount) > 0;
    const extra: [string, typeof ink][] = [
      ...([foreign && `Receipt: ${money(e.amount, e.currencyCode)}${Number(e.privateAmount) > 0 ? `, ${money(e.privateAmount, e.currencyCode)} private` : ""}`, vat.length > 0 && `VAT: ${vat.map((v) => `${v.rate}% ${money(v.amount, e.currencyCode)}`).join(", ")}`, e.note, e.guests && `Guests: ${e.guests}`].filter(Boolean) as string[]).map((t) => [t, grey] as [string, typeof ink]),
      ...e.warnings.map((t) => [t, amber] as [string, typeof ink]),
    ];
    room(34 + extra.length * 12); line(); y -= 8;
    put(`${i + 1}. ${describe(e)}`, M, 10, bold, ink, 390); right(money(e.companyAmount ?? 0), 10, bold); y -= 14;
    put(info, M + 14, 8, font, grey, 440); y -= 12;
    for (const [t, color] of extra) { put(t, M + 14, 8, font, color, 440); y -= 12; }
    y -= 4;
  });
  room(80); line(); y -= 10;
  const totals: [string, string, boolean?][] = [["Total", money(c.total), true]];
  if (Number(c.total) !== Number(c.payable)) totals.push(["Paid by company card or by the company", `-${money(Number(c.total) - Number(c.payable))}`]);
  if (Number(c.advance) > 0) totals.push(["Already paid in advance", `-${money(c.advance)}`]);
  totals.push(["To pay back to the employee", money(c.status === "REJECTED" ? 0 : toPay(c)), true]);
  for (const [k, v, b] of totals) { put(k, M, 10, b ? bold : font); right(v, 10, b ? bold : font); y -= 17; }

  for (const [i, e] of c.expenses.entries()) {
    if (!e.file) continue;
    const label = `${c.number} · receipt ${i + 1} · ${describe(e)}`;
    try {
      if (e.file.mime === "application/pdf") {
        const src = await PDFDocument.load(e.file.data, { ignoreEncryption: true });
        for (const p of await pdf.copyPages(src, src.getPageIndices().slice(0, 30))) pdf.addPage(p);
        continue;
      }
      if (e.file.mime !== "image/jpeg" && e.file.mime !== "image/png") throw new Error("format");
      const img = e.file.mime === "image/png" ? await pdf.embedPng(e.file.data) : await pdf.embedJpg(e.file.data);
      const k = Math.min((W - 2 * M) / img.width, (H - 2 * M - 24) / img.height, 1), w = img.width * k, h = img.height * k;
      page = pdf.addPage([W, H]); y = H - M; put(label, M, 9, font, grey);
      page.drawImage(img, { x: (W - w) / 2, y: H - M - 24 - h, width: w, height: h });
    } catch {
      page = pdf.addPage([W, H]); y = H - M; put(label, M, 9, font, grey); y -= 20; put("This receipt cannot be shown in the PDF. Open it in the app.", M, 10);
    }
  }
  return Buffer.from(await pdf.save());
}
