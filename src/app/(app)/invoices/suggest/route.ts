import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeInvoices, invoiceAccess, invoiceWhere } from "@/lib/invoices";
import { formatDate, formatMoney } from "@/lib/po";
import { hasPermission } from "@/lib/auth";

// Suggestions while somebody types, and the orders of a supplier for Finance. Only what the person may see on invoices.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !(await canSeeInvoices(user))) return Response.json([], { status: 403 });
  const access = await invoiceAccess(user), p = new URL(req.url).searchParams, q = (p.get("q") ?? "").trim().slice(0, 80), kind = p.get("kind");
  const c = { contains: q, mode: "insensitive" as const };
  if (kind === "supplier") {
    const all = access.viewAll || hasPermission(user, "supplier.manage");
    const rows = await db.supplier.findMany({ where: { tenantId: user.tenantId, OR: [{ name: c }, { tradingName: c }, { number: c }, { erpNumber: c }], ...(all ? {} : { invoices: { some: await invoiceWhere(user, access) } }) }, orderBy: { name: "asc" }, take: 10, select: { id: true, name: true, number: true, city: true } });
    return Response.json(rows.map((s) => ({ value: s.id, label: s.name, sub: [s.number, s.city].filter(Boolean).join(" · ") })));
  }
  if (kind === "item") {
    const rows = await db.invoiceLine.findMany({ where: { itemKey: { not: null }, invoice: await invoiceWhere(user, access), OR: [{ itemNo: c }, { supplierPartNo: c }, { description: c }] }, distinct: ["itemKey"], orderBy: [{ itemKey: "asc" }, { id: "desc" }], take: 10, select: { itemKey: true, itemNo: true, supplierPartNo: true, description: true, invoice: { select: { supplier: { select: { name: true } } } } } });
    return Response.json(rows.map((l) => ({ value: l.itemKey, label: [l.itemNo ?? l.supplierPartNo, l.description].filter(Boolean).join(" · "), sub: [l.invoice.supplier?.name, l.itemNo && l.supplierPartNo].filter(Boolean).join(" ") })));
  }
  // The orders (without prices) and the earlier invoices of a supplier, to connect an invoice by hand.
  if (kind === "orders" && access.finance) {
    const supplierId = p.get("supplier") ?? "", where = { companyId: access.companyId, supplierId };
    const [pos, invoices] = await Promise.all([
      db.purchaseOrder.findMany({ where: { ...where, sentAt: { not: null }, status: { not: "CANCELLED" } }, orderBy: { orderDate: "desc" }, take: 200, select: { id: true, number: true, currencyCode: true, status: true, paymentTerm: { select: { days: true } }, lines: { orderBy: { lineNo: "asc" }, select: { lineNo: true, itemNo: true, description: true, quantity: true, uom: true } } } }),
      db.invoice.findMany({ where: { ...where, kind: "INVOICE", status: { notIn: ["DRAFT", "CANCELLED"] } }, orderBy: { invoiceDate: "desc" }, take: 100, select: { id: true, number: true, invoiceDate: true, total: true, currencyCode: true, status: true } }),
    ]);
    return Response.json({
      pos: pos.map((o) => ({ id: o.id, number: o.number, currency: o.currencyCode, closed: o.status === "CLOSED", days: o.paymentTerm?.days ?? null, lines: o.lines.map((l) => ({ no: l.lineNo, label: `${[l.itemNo, l.description].filter(Boolean).join(" · ").slice(0, 70)} · ${Number(l.quantity).toLocaleString("en-GB")} ${l.uom}` })) })),
      invoices: invoices.map((i) => ({ id: i.id, label: `${i.number} · ${formatDate(i.invoiceDate)} · ${formatMoney(i.total, i.currencyCode)}${i.status === "WAITING_CREDIT" ? " · waits for a credit note" : ""}` })),
    });
  }
  return Response.json([]);
}
