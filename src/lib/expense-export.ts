import "server-only";
import { shownLink } from "@/lib/books-sync";
import { sendsFrom } from "@/lib/claims-sync";
import { db } from "@/lib/db";
import { describe, toPay } from "@/lib/expenses";
import { bookingLines, CLAIM_STATUS, PAID_WITH, readVat, unitLabel } from "@/lib/expense-rules";
import { toXlsx, type Cell } from "@/lib/xlsx-write";
import type { Prisma } from "@/generated/prisma/client";

export const FILTERS = ["status", "person", "department", "month"] as const;
export type ClaimFilter = Partial<Record<(typeof FILTERS)[number], string>>;
const STATUSES = ["IN_APPROVAL", "REJECTED", "APPROVED", "PAID"] as const;
export function claimFilter(sp: Record<string, string | undefined>): ClaimFilter {
  return {
    status: STATUSES.find((s) => s === sp.status), person: sp.person || undefined, department: sp.department || undefined,
    month: /^20\d{2}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month : undefined,
  };
}
export function claimWhere(companyId: string, f: ClaimFilter): Prisma.ExpenseClaimWhereInput {
  const [y, m] = (f.month ?? "").split("-").map(Number);
  return {
    companyId, status: f.status ? (f.status as (typeof STATUSES)[number]) : { not: "DRAFT" }, userId: f.person, departmentId: f.department,
    ...(f.month ? { submittedAt: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } } : {}),
  };
}

// Approved and not in an earlier export. What went to the accounting program, or is on its way there, is left out: it must not be booked twice.
export async function newForAccounts(companyId: string): Promise<Prisma.ExpenseClaimWhereInput> {
  const [link, s] = await Promise.all([shownLink(companyId), db.expenseSettings.findUnique({ where: { companyId } })]), from = link && s && sendsFrom(link, s);
  return {
    companyId, status: { in: ["APPROVED", "PAID"] }, exportedAt: null,
    OR: [
      { booksDoneAt: { not: null }, expenses: { some: { paidWith: { not: "OWN" }, booksId: null } } },
      { booksDoneAt: null, booksId: null, expenses: { none: { booksId: { not: null } } }, ...(link ? { NOT: { booksError: null, OR: [{ booksAsked: true }, ...(from ? [{ approvedAt: { gte: from } }] : [])] } } : {}) },
    ],
  };
}
// Already in the accounting program when the file was made.
const sent = (c: { booksDoneAt: Date | null; exportedAt: Date | null }) => !!c.booksDoneAt && !!c.exportedAt && c.booksDoneAt <= c.exportedAt;

export async function exportBatches(companyId: string) {
  const rows = await db.expenseClaim.groupBy({ by: ["exportedAt"], where: { companyId, exportedAt: { not: null } }, _count: true, orderBy: { exportedAt: "desc" }, take: 5 });
  return rows.map((r) => ({ at: r.exportedAt!.toISOString(), claims: r._count }));
}

const HEAD = [
  "Claim", "Status", "Employee number", "Employee", "Department", "Date", "Shop or company", "Type", "GL account", "GL account name", "Cost centre", "Project", "Tax code", "VAT %",
  "Net", "VAT", "Total", "Currency", "Receipt currency", "Receipt total", "Private part", "Paid with", "To pay back", "Note", "Guests", "Explanation", "Trip", "Approved on", "To be paid on", "Paid on", "Receipt file",
];
const WIDTHS = [13, 20, 12, 22, 16, 11, 28, 20, 11, 22, 12, 12, 13, 7, 11, 10, 11, 9, 9, 11, 10, 18, 11, 28, 28, 28, 24, 11, 11, 11, 30];
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const clean = (s: string) => s.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40);

async function load(where: Prisma.ExpenseClaimWhereInput) {
  return db.expenseClaim.findMany({
    where, orderBy: [{ number: "asc" }],
    include: {
      user: { select: { name: true, employeeNumber: true } }, department: true,
      expenses: { include: { type: { include: { glAccount: true } }, costCentre: true, trip: { select: { number: true, title: true } }, file: { select: { mime: true } } }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }] },
    },
  });
}

// One Excel row per expense and VAT rate. The rows of a claim add up to its total.
export async function claimsXlsx(where: Prisma.ExpenseClaimWhereInput, withFiles: boolean) {
  const claims = await load(where), files: { expenseId: string; name: string }[] = [];
  const codes = new Map((await db.taxCode.findMany({ where: { companyId: { in: [...new Set(claims.map((c) => c.companyId))] } }, select: { id: true, code: true } })).map((t) => [t.id, t.code]));
  const rows: Cell[][] = [HEAD];
  for (const c of claims) {
    const inBooks = withFiles && sent(c);
    c.expenses.forEach((e, i) => {
      if (inBooks && (e.booksId || e.paidWith === "OWN")) return;
      const total = Number(e.companyAmount ?? 0), amount = Number(e.amount ?? 0), name = e.file ? `${c.number}-${String(i + 1).padStart(2, "0")} ${clean(e.merchant ?? "receipt")}.${EXT[e.file.mime] ?? "bin"}` : null;
      if (name) files.push({ expenseId: e.id, name });
      bookingLines(total, amount ? total / amount : 0, readVat(e.vat)).forEach((l, n) => rows.push([
        c.number, CLAIM_STATUS[c.status], c.user.employeeNumber, c.user.name, c.department?.name ?? null, e.spentOn, describe(e), e.type?.name ?? null, e.type?.glAccount?.code ?? null, e.type?.glAccount?.name ?? null,
        e.costCentre?.code ?? null, e.projectNo, l.taxCodeId ? codes.get(l.taxCodeId) ?? null : null, l.rate || null, l.net, l.vat || null, l.gross, c.currencyCode,
        ...(n === 0 ? [e.currencyCode, amount, Number(e.privateAmount) || null] : [null, null, null]), PAID_WITH.find((p) => p.key === e.paidWith)!.short, e.paidWith === "OWN" ? l.gross : 0,
        [e.note, e.type?.isDistance ? `${Number(e.distance)} ${unitLabel(e.distanceUnit)} × ${Number(e.distanceRate)}` : null].filter(Boolean).join(", ") || null, e.guests, e.reason, e.trip ? `${e.trip.number} ${e.trip.title}` : null,
        c.approvedAt, c.dueOn, c.paidOn, withFiles ? name : e.file ? "yes" : null,
      ]));
    });
    if (Number(c.advance) > 0 && !inBooks) rows.push([c.number, CLAIM_STATUS[c.status], c.user.employeeNumber, c.user.name, c.department?.name ?? null, null, "Money paid in advance, deducted", ...Array(9).fill(null), null, c.currencyCode, null, null, null, "Advance", -Number(c.advance), `To pay back in total: ${toPay(c)}`, ...Array(3).fill(null), c.approvedAt, c.dueOn, c.paidOn, null]);
  }
  return { claims, files, xlsx: await toXlsx("Expenses", rows, WIDTHS) };
}

// Excel list plus every receipt in one zip file.
export async function accountsZip(where: Prisma.ExpenseClaimWhereInput, name: string) {
  const { files, xlsx } = await claimsXlsx(where, true);
  const JSZip = (await import("jszip")).default, zip = new JSZip();
  zip.file(`${name}.xlsx`, xlsx);
  for (let i = 0; i < files.length; i += 20) {
    const part = files.slice(i, i + 20), data = await db.expenseFile.findMany({ where: { expenseId: { in: part.map((f) => f.expenseId) } }, select: { expenseId: true, data: true } });
    // Photos and PDFs are compressed already.
    for (const f of part) { const d = data.find((x) => x.expenseId === f.expenseId); if (d) zip.file(`receipts/${f.name}`, d.data, { compression: "STORE" }); }
  }
  return zip.generateAsync({ type: "nodebuffer" });
}
