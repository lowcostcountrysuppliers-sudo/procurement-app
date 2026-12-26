import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { INVOICE_STATUS, priceOf } from "@/lib/invoice-match";
import { lineWhere, searchWhere } from "@/lib/invoice-search";
import { canSeeInvoices, checkedText, INVOICE_INCLUDE, invoiceAccess, invoiceWhere, paidPeriod, poNumbers, signed } from "@/lib/invoices";
import { taxName, taxWord } from "@/lib/tax";
import { toXlsx, XLSX_MIME, type Cell } from "@/lib/xlsx-write";
import type { Prisma } from "@/generated/prisma/client";

// Excel: the payment list, the paid invoices (one row per invoice), or a search (one row per line, with item and codes).
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !(await canSeeInvoices(user))) return new Response("Not allowed", { status: 403 });
  const access = await invoiceAccess(user), p = Object.fromEntries(new URL(req.url).searchParams), list = p.list, seen = await invoiceWhere(user, access);
  if (list && !access.finance) return new Response("Not allowed", { status: 403 });
  const where: Prisma.InvoiceWhereInput = { AND: [seen, list === "pay" ? { status: "READY" } : list === "paid" ? paidPeriod(p.paid)?.where ?? { status: "PAID" } : searchWhere(p)] };
  const rows = await db.invoice.findMany({ where, include: { ...INVOICE_INCLUDE, supplier: { select: { id: true, name: true, number: true, email: true, erpNumber: true, iban: true, swiftBic: true, bankAccountNo: true } }, lines: { ...INVOICE_INCLUDE.lines, include: { ...INVOICE_INCLUDE.lines.include, category: true, glAccount: true, costCentre: true, department: true } } }, orderBy: list === "pay" ? [{ dueOn: { sort: "asc", nulls: "last" } }] : list === "paid" ? [{ paidOn: "desc" }] : [{ invoiceDate: { sort: "desc", nulls: "last" } }], take: 5000 });
  const day = new Date().toISOString().slice(0, 10), code = (x: { code: string; name: string } | null) => (x ? `${x.code} ${x.name}` : null);
  const country = access.company?.countryCode ?? "", tax = taxWord(country);
  let sheet: Cell[][];
  if (list) {
    sheet = [["Supplier", "Supplier number", "ERP number", "Invoice", "Kind", "Order", "Checked", "Invoice date", "Pay by", ...(list === "paid" ? ["Paid on"] : []), `Without ${tax}`, taxName(country), "Total", "Currency", "IBAN", "SWIFT / BIC", "Account number"],
      ...rows.map((r): Cell[] => [r.supplier?.name ?? r.supplierName, r.supplier?.number ?? null, r.supplier?.erpNumber ?? null, r.number, r.kind === "CREDIT_NOTE" ? "Credit note" : "Invoice", poNumbers(r).join(", "), checkedText(r), r.invoiceDate, r.dueOn, ...(list === "paid" ? [r.paidOn] : []), signed(r, r.net), signed(r, r.vat), signed(r, r.total), r.currencyCode, r.supplier?.iban ?? null, r.supplier?.swiftBic ?? null, r.supplier?.bankAccountNo ?? null])];
  } else {
    const dims = lineWhere(p), project = p.project?.trim().toLowerCase();
    const fits = (l: (typeof rows)[number]["lines"][number]) => !dims || ((!p.item || l.itemKey === p.item) && (!p.category || l.categoryId === p.category) && (!p.gl || l.glAccountId === p.gl) && (!p.costCentre || l.costCentreId === p.costCentre) && (!p.department || l.departmentId === p.department) && (!project || !!l.projectNo?.toLowerCase().includes(project)));
    sheet = [["Invoice date", "Supplier", "Supplier number", "Invoice", "Kind", "Status", "Pay by", "Paid on", "Order", "Item number", "Supplier part number", "Description", "Quantity", "Unit", "Invoice price", `Line without ${tax}`, "Currency", "Category", "GL account", "Cost centre", "Department", "Project number", `Invoice total with ${tax}`],
      ...rows.flatMap((r) => (r.lines.length ? r.lines.filter(fits) : [null]).map((l): Cell[] => [r.invoiceDate, r.supplier?.name ?? r.supplierName, r.supplier?.number ?? null, r.number, r.kind === "CREDIT_NOTE" ? "Credit note" : "Invoice", INVOICE_STATUS[r.status].label, r.dueOn, r.paidOn,
        l?.po?.number ?? null, l?.itemNo ?? null, l?.supplierPartNo ?? null, l?.description ?? null, l ? Number(l.quantity) : null, l?.uom ?? null, l ? priceOf(signed(r, l.lineTotal), Number(l.quantity)) : null, l ? signed(r, l.lineTotal) : signed(r, r.net), r.currencyCode, code(l?.category ?? null), code(l?.glAccount ?? null), code(l?.costCentre ?? null), l?.department?.name ?? null, l?.projectNo ?? null, signed(r, r.total)]))];
  }
  const name = list === "pay" ? "invoices-to-pay" : list === "paid" ? `invoices-paid${paidPeriod(p.paid) ? `-in-${p.paid}` : ""}` : "invoices";
  return fileResponse({ data: await toXlsx("Invoices", sheet, sheet[0].map((h) => (["Supplier", "Description", "Checked", "IBAN"].includes(String(h)) ? 28 : 16))), mime: XLSX_MIME, fileName: `${name}-${day}.xlsx` });
}
