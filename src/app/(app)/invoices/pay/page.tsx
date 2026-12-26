import { formatMoment, isoDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { checkedText, INVOICE_INCLUDE, poNumbers, requireInvoices, signed } from "@/lib/invoices";
import { shownLink, xeroState } from "@/lib/xero-sync";
import { InvoiceHeader, Notice, secondary } from "../ui";
import { PayList } from "./pay-list";

export default async function PayPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const sp = await searchParams, { access } = await requireInvoices("finance");
  const link = await shownLink(access.companyId);
  const list = await db.invoice.findMany({ where: { companyId: access.companyId, status: "READY" }, include: INVOICE_INCLUDE, orderBy: [{ dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] });
  const rows = list.map((i) => ({ id: i.id, supplier: i.supplier!.name, number: i.number!, orders: i.withoutPo ? "No PO" : poNumbers(i).join(", ") || "–", checked: checkedText(i), due: isoDate(i.dueOn), vat: signed(i, i.vat), amount: signed(i, i.total), currency: i.currencyCode, xero: link && xeroState(link, i) }));
  return (
    <div className="max-w-6xl space-y-5">
      <InvoiceHeader access={access} active="pay" intro="Checked invoices, ready to be paid.">{[["pay", "to pay"], ["paid", "paid"]].map(([list, what]) => <a key={list} href={`/invoices/export?list=${list}`} className={secondary}>Export Excel: {what}</a>)}</InvoiceHeader>
      <Notice msg={sp.msg} error={sp.error} />
      <PayList key={rows.map((r) => `${r.id}${r.xero?.state ?? ""}`).join()} rows={rows} today={isoDate(today())} xero={link && { looked: link.lookedAt ? formatMoment(link.lookedAt) : null, broken: !!link.brokenAt }} />
    </div>
  );
}
