import "server-only";
import type { InvoiceStatus, Prisma } from "@/generated/prisma/client";
import { INVOICE_STATUS } from "@/lib/invoice-match";

export type Params = Record<string, string | undefined>;
export const DIMENSIONS = ["item", "category", "gl", "costCentre", "department", "project"] as const;
const day = (s?: string) => { const d = /^\d{4}-\d{2}-\d{2}$/.test(s ?? "") ? new Date(`${s}T00:00:00Z`) : null; return d && !Number.isNaN(d.getTime()) ? d : undefined; };
const num = (s?: string) => { const n = Number((s ?? "").replace(",", ".")); return s?.trim() && Number.isFinite(n) ? n : undefined; };
const range = (from?: Date, to?: Date) => (from || to ? { gte: from, lte: to } : undefined);

// The filter for lines: everything chosen under Dimensions must fit the same line.
export const lineWhere = (p: Params): Prisma.InvoiceLineWhereInput | null => {
  const w: Prisma.InvoiceLineWhereInput = {
    ...(p.item ? { itemKey: p.item } : {}), ...(p.category ? { categoryId: p.category } : {}), ...(p.gl ? { glAccountId: p.gl } : {}), ...(p.costCentre ? { costCentreId: p.costCentre } : {}), ...(p.department ? { departmentId: p.department } : {}),
    ...(p.project?.trim() ? { projectNo: { contains: p.project.trim().slice(0, 60), mode: "insensitive" } } : {}),
  };
  return Object.keys(w).length ? w : null;
};
export function searchWhere(p: Params): Prisma.InvoiceWhereInput {
  const lines = lineWhere(p), c = (s: string) => ({ contains: s.trim().slice(0, 60), mode: "insensitive" as const }), total = { gte: num(p.min), lte: num(p.max) };
  return { AND: [
    p.supplier ? { supplierId: p.supplier } : {}, p.number?.trim() ? { number: c(p.number) } : {}, p.po?.trim() ? { lines: { some: { po: { is: { number: c(p.po) } } } } } : {},
    p.status && p.status in INVOICE_STATUS ? { status: p.status as InvoiceStatus } : {}, { invoiceDate: range(day(p.from), day(p.to)) }, { dueOn: range(day(p.dueFrom), day(p.dueTo)) },
    total.gte !== undefined || total.lte !== undefined ? { total } : {}, lines ? { lines: { some: lines } } : {},
  ] };
}
export const FIELDS = ["supplier", "number", "po", "status", "from", "to", "dueFrom", "dueTo", "min", "max", ...DIMENSIONS] as const;
export const isSearch = (p: Params) => FIELDS.some((k) => p[k]?.trim());
