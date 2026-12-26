import "server-only";
import { z } from "zod";
import { isoDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import type { Prisma } from "@/generated/prisma/client";

export const PO_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "SENT", "ACKNOWLEDGED", "CLOSED", "CANCELLED"] as const;
export type PoStatusKey = (typeof PO_STATUSES)[number];

export const PO_STATUS_LABEL: Record<PoStatusKey, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Pending approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SENT: "Sent to supplier",
  ACKNOWLEDGED: "Acknowledged",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

export const PO_STATUS_STYLE: Record<PoStatusKey, string> = {
  DRAFT: "bg-slate-100 text-slate-700",
  PENDING_APPROVAL: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-700",
  SENT: "bg-blue-50 text-blue-700",
  ACKNOWLEDGED: "bg-indigo-50 text-indigo-700",
  CLOSED: "bg-slate-100 text-slate-500",
  CANCELLED: "bg-slate-100 text-slate-400 line-through",
};

// Everyone's purchase orders: buyers and people who may read all orders.
export const canViewAllPOs = (u: CurrentUser) =>
  moduleOn(u.tenant, "purchase_orders") && (hasPermission(u, "po.manage") || hasPermission(u, "request.read.all"));
// The menu and list: approvers (Manager, Director, Legal) see only the orders routed to them.
// Legal approves contracts only, so Legal users get no purchase order menu.
const onlyLegal = (u: CurrentUser) => u.memberships.length > 0 && u.memberships.every((m) => m.role.key === "legal");
export const canViewPOs = (u: CurrentUser) =>
  canViewAllPOs(u) || (moduleOn(u.tenant, "purchase_orders") && hasPermission(u, "approval.decide") && !onlyLegal(u));
// A step open to "any approver" belongs to everyone who may approve.
export const anyApprover = (u: CurrentUser) => (hasPermission(u, "approval.decide") ? [{ userId: null, roleId: null }] : []);
// Finance opens only the orders and contracts that an approval rule sends to Finance.
export const approvesByRule = (u: CurrentUser) => hasPermission(u, "approval.decide") || hasPermission(u, "finance.export");
// Orders whose approval workflow has (or had) a step for this user: by name, by role, or "any approver".
export async function myApprovalPoIds(u: CurrentUser) {
  const { db } = await import("@/lib/db");
  const roleIds = u.memberships.map((m) => m.roleId);
  const tasks = await db.approvalTask.findMany({
    where: { tenantId: u.tenantId, docType: "PURCHASE_ORDER", OR: [{ decidedById: u.id }, { userId: u.id }, { roleId: { in: roleIds } }, ...anyApprover(u)] },
    select: { docId: true },
  });
  return [...new Set(tasks.map((t) => t.docId))];
}
export async function canOpenPO(u: CurrentUser, poId: string) {
  if (canViewAllPOs(u)) return true;
  if (!moduleOn(u.tenant, "purchase_orders") || !approvesByRule(u)) return false;
  return (await myApprovalPoIds(u)).includes(poId);
}

const optText = (max = 200) =>
  z.string().trim().max(max).transform((v) => (v === "" ? null : v)).nullable().optional();
const optDate = z
  .string()
  .trim()
  .refine((v) => v === "" || !Number.isNaN(Date.parse(v)), "Date is not valid")
  .transform((v) => (v === "" ? null : new Date(v)))
  .nullable()
  .optional();
const num = (label: string, min = 0) =>
  z.coerce.number({ message: `${label} must be a number` }).min(min, `${label} cannot be below ${min}`);

export const lineSchema = z.object({
  lineNo: z.union([z.literal(""), z.coerce.number().int().positive()]).optional(),
  itemNo: optText(60),
  itemRevision: optText(20),
  description: z.string().trim().min(1, "Every line needs a description").max(500),
  supplierPartNo: optText(60),
  categoryId: optText(40),
  drawingRefs: optText(200),
  material: optText(100),
  quantity: num("Quantity").refine((v) => v > 0, "Quantity must be more than 0"),
  uom: z.string().trim().min(1).max(10).default("pcs"),
  unitPrice: num("Unit price"),
  taxCodeId: optText(40),
  unitWeightKg: z
    .union([z.literal(""), z.coerce.number().min(0, "Weight cannot be negative")])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  dueDate: optDate,
  projectNo: optText(60),
  glAccountId: optText(40),
  costCentreId: optText(40),
  catalogItemId: optText(40),
});
export type LineInput = z.infer<typeof lineSchema>;

export const headerSchema = z.object({
  companyId: z.string().min(1, "Choose a company"),
  supplierId: z.string().min(1, "Choose a supplier"),
  currencyCode: z.string().length(3, "Choose a currency"),
  orderDate: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Order date is required").transform((v) => new Date(v)),
  quoteNo: optText(60),
  quoteDate: optDate,
  ackDueDate: optDate,
  shipTo: optText(500),
  deliveryAddressId: optText(40),
  incoterm: optText(3),
  incotermPlace: optText(100),
  freightBy: z.enum(["SUPPLIER", "BUYER", ""]).transform((v) => (v === "" ? null : v)).optional(),
  paymentTermId: optText(40),
  termsTemplateId: optText(40),
  termsText: optText(50000),
  buyerPhone: optText(50),
  projectNo: optText(60),
  departmentId: optText(40),
  notes: optText(2000),
  internalNotes: optText(2000),
});

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function lineTotals(lines: (LineInput & { taxRate: number })[]) {
  let net = 0, tax = 0;
  const withTotals = lines.map((l) => {
    const lineTotal = round2(l.quantity * l.unitPrice);
    net += lineTotal;
    tax += round2((lineTotal * l.taxRate) / 100);
    return { ...l, lineTotal };
  });
  return { lines: withTotals, net: round2(net), tax: round2(tax), gross: round2(net + tax) };
}

// Converts an amount into the company currency using the latest stored rate. Null when no rate is known.
export async function toCompanyCurrency(amount: number, from: string, to: string) {
  if (from === to) return amount;
  const perEuro = async (c: string) =>
    c === "EUR" ? 1 : Number((await db.exchangeRate.findFirst({ where: { base: "EUR", quote: c }, orderBy: { rateDate: "desc" } }))?.rate ?? 0);
  const [a, b] = await Promise.all([perEuro(from), perEuro(to)]);
  return a && b ? (amount / a) * b : null;
}

export async function nextPoNumber(tx: Prisma.TransactionClient, companyId: string) {
  const c = await tx.company.update({ where: { id: companyId }, data: { nextPoNumber: { increment: 1 } } });
  return `${c.poPrefix}-${String(c.nextPoNumber - 1).padStart(6, "0")}`;
}

// What a sent version looked like; stored to mark changed lines on the next version.
export type SnapshotLine = {
  lineNo: number; itemNo: string | null; itemRevision: string | null; description: string; supplierPartNo: string | null;
  drawingRefs: string | null; material: string | null; quantity: string; uom: string; unitPrice: string;
  unitWeightKg: string | null; dueDate: string | null; projectNo: string | null; lineTotal: string;
};

export function snapshotLine(l: {
  lineNo: number; itemNo: string | null; itemRevision: string | null; description: string; supplierPartNo: string | null;
  drawingRefs: string | null; material: string | null; quantity: unknown; uom: string; unitPrice: unknown;
  unitWeightKg: unknown; dueDate: Date | null; projectNo: string | null; lineTotal: unknown;
}): SnapshotLine {
  return {
    lineNo: l.lineNo, itemNo: l.itemNo, itemRevision: l.itemRevision, description: l.description, supplierPartNo: l.supplierPartNo,
    drawingRefs: l.drawingRefs, material: l.material, quantity: String(l.quantity), uom: l.uom, unitPrice: String(l.unitPrice),
    unitWeightKg: l.unitWeightKg == null ? null : String(l.unitWeightKg), dueDate: l.dueDate ? isoDate(l.dueDate) : null,
    projectNo: l.projectNo, lineTotal: String(l.lineTotal),
  };
}

// A = added, C = changed, D = deleted, compared with the previous sent version.
export function lineChanges(current: SnapshotLine[], previous: SnapshotLine[] | null) {
  const marks = new Map<number, "A" | "C">();
  if (!previous) return { marks, deleted: [] as SnapshotLine[] };
  const prev = new Map(previous.map((l) => [l.lineNo, l]));
  for (const l of current) {
    const p = prev.get(l.lineNo);
    if (!p) marks.set(l.lineNo, "A");
    else if ((Object.keys(l) as (keyof SnapshotLine)[]).some((k) => k !== "lineTotal" && normalise(l[k]) !== normalise(p[k]))) {
      marks.set(l.lineNo, "C");
    }
  }
  const currentNos = new Set(current.map((l) => l.lineNo));
  return { marks, deleted: previous.filter((l) => !currentNos.has(l.lineNo)) };
}
const normalise = (v: unknown) => (v == null ? "" : /^-?\d+(\.\d+)?$/.test(String(v)) ? String(Number(v)) : String(v));

export function formatMoney(amount: unknown, currency: string) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: 2 }).format(Number(amount));
}
export { formatDate, isoDate } from "@/lib/dates";
