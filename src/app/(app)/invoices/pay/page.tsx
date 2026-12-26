import { formatMoment, isoDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { checkedText, INVOICE_INCLUDE, poNumbers, requireInvoices, signed } from "@/lib/invoices";
import { booksState, shownLink } from "@/lib/books-sync";
import { taxName } from "@/lib/tax";
import { InvoiceHeader, Notice, secondary } from "../ui";
import { PayList } from "./pay-list";

export default async function PayPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const sp = await searchParams, { access, company } = await requireInvoices("finance");
  const link = await shownLink(access.companyId);
  const list = await db.invoice.findMany({ where: { companyId: access.companyId, status: "READY" }, include: INVOICE_INCLUDE, orderBy: [{ dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] });
  const rows = list.map((i) => ({ id: i.id, supplier: i.supplier!.name, number: i.number!, orders: i.withoutPo ? "No PO" : poNumbers(i).join(", ") || "–", checked: checkedText(i), due: isoDate(i.dueOn), vat: signed(i, i.vat), amount: signed(i, i.total), currency: i.currencyCode, books: link && booksState(link, i) }));
  return (
    <div className="max-w-6xl space-y-5">
      <InvoiceHeader access={access} active="pay" intro="Checked invoices, ready to be paid.">{[["pay", "to pay"], ["paid", "paid"]].map(([list, what]) => <a key={list} href={`/invoices/export?list=${list}`} className={secondary}>Export Excel: {what}</a>)}</InvoiceHeader>
      <Notice msg={sp.msg} error={sp.error} />
      <PayList key={rows.map((r) => `${r.id}${r.books?.state ?? ""}`).join()} rows={rows} today={isoDate(today())} tax={taxName(company.countryCode)} books={link && { program: link.program, looked: link.lookedAt ? formatMoment(link.lookedAt) : null, broken: link.broken }} />
    </div>
  );
}
