import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { isService } from "@/lib/invoice-match";
import { moduleOn } from "@/lib/modules";
import type { InvoiceSettings, Prisma } from "@/generated/prisma/client";

type Db = Prisma.TransactionClient | typeof db;
export const receiptsOn = (t: { modulesOff: string[] }) => moduleOn(t, "invoices") && moduleOn(t, "purchase_orders");
export const isAdminOf = (u: CurrentUser, companyId: string) => u.memberships.some((m) => m.companyId === companyId && m.role.key === "admin");

// Which orders somebody may receive: Warehouse and company admins all of them, buyers their own, everybody else what they asked for in the catalog.
export function receivable(u: CurrentUser): Prisma.PurchaseOrderWhereInput {
  const all = u.memberships.filter((m) => hasPermission(u, "goods.receive", m.companyId)).map((m) => m.companyId);
  const buys = u.memberships.filter((m) => hasPermission(u, "po.manage", m.companyId)).map((m) => m.companyId);
  return {
    tenantId: u.tenantId, companyId: { in: u.memberships.map((m) => m.companyId) },
    OR: [{ companyId: { in: all } }, { companyId: { in: buys }, buyerId: u.id }, { request: { is: { userId: u.id } } }],
  };
}
export const canReceivePo = async (u: CurrentUser, poId: string) => receiptsOn(u.tenant) && (await db.purchaseOrder.count({ where: { AND: [receivable(u), { id: poId }] } })) > 0;
// The menu: people who receive for others always, employees once an order of theirs is on its way.
export const canReceive = async (u: CurrentUser) => receiptsOn(u.tenant) && (hasPermission(u, "goods.receive") || hasPermission(u, "po.manage") || (await db.purchaseOrder.count({ where: { AND: [receivable(u), { sentAt: { not: null } }] } })) > 0);

// Sent at least once, also while the buyer prepares a new version, and not finished.
export const ON_ITS_WAY = { sentAt: { not: null }, status: { notIn: ["CLOSED", "CANCELLED"] } } satisfies Prisma.PurchaseOrderWhereInput;

export const needsReceipt = (s: Pick<InvoiceSettings, "receiptGoods" | "receiptServices">, uom: string) => (isService(uom) ? s.receiptServices : s.receiptGoods);

export type Arrived = { good: number; damaged: number; last: Date | null };
type LineKey = { poId: string; lineNo: number; quantity: unknown; deliveredOn: Date | null };
export const lineKey = (poId: string, lineNo: number) => `${poId}|${lineNo}`;

// What has arrived per order line. A delivery date that was entered before this module existed counts as complete.
export async function arrivedOf(lines: LineKey[], tx: Db = db) {
  const rows = lines.length ? await tx.goodsReceiptLine.findMany({ where: { receipt: { poId: { in: [...new Set(lines.map((l) => l.poId))] } } }, select: { poLineNo: true, quantity: true, damaged: true, receipt: { select: { poId: true, receivedOn: true, cancelledAt: true } } } }) : [];
  const byLine = Map.groupBy(rows, (r) => lineKey(r.receipt.poId, r.poLineNo));
  return new Map<string, Arrived>(lines.map((l) => {
    const key = lineKey(l.poId, l.lineNo), all = byLine.get(key), live = all?.filter((r) => !r.receipt.cancelledAt) ?? [];
    if (!all?.length) return [key, { good: l.deliveredOn ? Number(l.quantity) : 0, damaged: 0, last: l.deliveredOn }];
    const damaged = live.reduce((a, r) => a + Number(r.damaged), 0), total = live.reduce((a, r) => a + Number(r.quantity), 0);
    return [key, { good: Math.round((total - damaged) * 1e4) / 1e4, damaged: Math.round(damaged * 1e4) / 1e4, last: live.reduce<Date | null>((a, r) => (!a || r.receipt.receivedOn > a ? r.receipt.receivedOn : a), null) }];
  }));
}

// Keeps the delivery date of each line right: reminders, the on-time figure and the employee's request use it.
export async function syncDelivered(poId: string) {
  const [lines, rows] = await Promise.all([
    db.purchaseOrderLine.findMany({ where: { poId }, select: { id: true, lineNo: true, quantity: true, deliveredOn: true } }),
    db.goodsReceiptLine.findMany({ where: { receipt: { poId } }, select: { poLineNo: true, quantity: true, damaged: true, receipt: { select: { receivedOn: true, cancelledAt: true } } }, orderBy: { receipt: { receivedOn: "asc" } } }),
  ]);
  for (const l of lines) {
    const mine = rows.filter((r) => r.poLineNo === l.lineNo);
    if (!mine.length) continue;
    let good = 0, on: Date | null = null;
    for (const r of mine) if (!r.receipt.cancelledAt && !on) { good += Number(r.quantity) - Number(r.damaged); if (good >= Number(l.quantity) - 1e-6) on = r.receipt.receivedOn; }
    if (on?.getTime() !== l.deliveredOn?.getTime()) await db.purchaseOrderLine.update({ where: { id: l.id }, data: { deliveredOn: on } });
  }
}

// ---- How far an order is: arrived, on invoices, paid ----

const COUNTS = { notIn: ["DRAFT", "CANCELLED", "REJECTED"] } satisfies Prisma.EnumInvoiceStatusFilter;
export async function poProgress(poId: string) {
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { lines: { orderBy: { lineNo: "asc" } }, company: { select: { invoiceSettings: true, countryCode: true } } } });
  const [arrived, receipts, invoices] = await Promise.all([
    arrivedOf(po.lines.map((l) => ({ ...l, poId }))),
    db.goodsReceipt.findMany({ where: { poId }, orderBy: [{ receivedOn: "asc" }, { createdAt: "asc" }], select: { id: true, number: true, receivedOn: true, cancelledAt: true } }),
    db.invoice.findMany({ where: { kind: "INVOICE", status: COUNTS, lines: { some: { poId } } }, orderBy: { checkedAt: "asc" }, include: { lines: true, credits: { where: { status: COUNTS } } } }),
  ]);
  const settings = po.company.invoiceSettings ?? { receiptGoods: true, receiptServices: true };
  const lines = po.lines.map((l) => {
    const a = arrived.get(lineKey(poId, l.lineNo))!, ordered = Number(l.quantity), needs = needsReceipt(settings, l.uom);
    const invoiced = invoices.flatMap((i) => i.lines.filter((x) => x.poId === poId && x.poLineNo === l.lineNo)).reduce((s, x) => s + Number(x.quantity) - Number(x.creditedQty), 0);
    return { ...l, ordered, ...a, needs, invoiced: Math.round(invoiced * 1e4) / 1e4, open: needs ? Math.max(0, Math.round((ordered - a.good) * 1e4) / 1e4) : 0 };
  });
  // A credit note counts for this order with the share the order has in the invoice.
  const money = (list: typeof invoices, credits: "all" | "paid") => list.reduce((s, i) => {
    const mine = i.lines.filter((l) => l.poId === poId).reduce((a, l) => a + Number(l.lineTotal), 0), all = i.lines.reduce((a, l) => a + Number(l.lineTotal), 0);
    const back = i.credits.filter((c) => credits === "all" || c.status === "PAID").reduce((a, c) => a + Number(c.net ?? 0), 0);
    return s + mine - (all ? back * (mine / all) : 0);
  }, 0);
  const any = lines.some((l) => l.needs && l.good + l.damaged > 0), complete = lines.every((l) => l.open === 0);
  return {
    po, lines, receipts, invoices, any, complete, state: !any ? null : complete ? "Received" as const : "Partly received" as const,
    arrivedValue: lines.reduce((a, l) => a + l.good * Number(l.unitPrice), 0), invoicedValue: money(invoices, "all"), paidValue: money(invoices.filter((i) => i.status === "PAID"), "paid"),
    openInvoices: invoices.filter((i) => i.status !== "PAID" || i.credits.some((c) => c.status !== "PAID")),
  };
}

// An order closes by itself when everything has arrived, is on an invoice and is paid.
export async function closeIfDone(poId: string) {
  const p = await poProgress(poId);
  if (!["SENT", "ACKNOWLEDGED"].includes(p.po.status) || !p.invoices.length || p.openInvoices.length) return false;
  const drafts = await db.invoice.count({ where: { status: "DRAFT", lines: { some: { poId } } } });
  const tasks = await db.poPriceTask.count({ where: { poId, doneAt: null } });
  if (drafts || tasks || !(p.complete || p.po.noMoreAt)) return false;
  if (!p.lines.every((l) => l.invoiced >= (l.needs ? Math.min(l.good, l.ordered) : p.po.noMoreAt ? 0 : l.ordered) - 1e-6)) return false;
  const { count } = await db.purchaseOrder.updateMany({ where: { id: poId, status: { in: ["SENT", "ACKNOWLEDGED"] } }, data: { status: "CLOSED", closedAt: new Date(), closedAuto: true } });
  if (count) await audit({ tenantId: p.po.tenantId, action: "po.closed", entityType: "PurchaseOrder", entityId: poId, details: { number: p.po.number, by: "everything arrived and is paid" } });
  return count > 0;
}
// A payment or a receipt was taken back.
export const reopenIfAuto = async (poId: string) => {
  const po = await db.purchaseOrder.findUnique({ where: { id: poId } });
  if (po?.status !== "CLOSED" || !po.closedAuto) return;
  await db.purchaseOrder.update({ where: { id: poId }, data: { status: po.ackAt ? "ACKNOWLEDGED" : "SENT", closedAt: null, closedAuto: false } });
  await audit({ tenantId: po.tenantId, action: "po.reopened", entityType: "PurchaseOrder", entityId: poId, details: { number: po.number } });
};

// "Partly received" and "Received" for a list of orders.
export async function receivedStates(poIds: string[]) {
  const lines = poIds.length ? await db.purchaseOrderLine.findMany({ where: { poId: { in: poIds } }, select: { poId: true, lineNo: true, quantity: true, uom: true, deliveredOn: true } }) : [];
  const arrived = await arrivedOf(lines), out = new Map<string, "Partly received" | "Received">();
  for (const [id, ls] of Map.groupBy(lines, (l) => l.poId)) {
    const got = ls.map((l) => ({ a: arrived.get(lineKey(id, l.lineNo))!, q: Number(l.quantity) }));
    if (got.some((x) => x.a.good + x.a.damaged > 0)) out.set(id, got.every((x) => x.a.good >= x.q - 1e-6) ? "Received" : "Partly received");
  }
  return out;
}
