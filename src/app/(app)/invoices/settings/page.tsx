import { SubmitButton } from "@/components/submit-button";
import { invoiceReader } from "@/lib/invoice-ai";
import { APPROVAL_CHOICES } from "@/lib/invoice-match";
import { invoiceSettings, requireInvoices } from "@/lib/invoices";
import { saveInvoiceSettings } from "../actions";
import { card, field, InvoiceHeader, Notice, primary } from "../ui";

export default async function InvoiceSettingsPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const sp = await searchParams, { access, company } = await requireInvoices("finance"), s = await invoiceSettings(access.companyId), c = company.currencyCode;
  const num = (name: string, label: string, value: unknown, unit: string) => <label className="block text-sm font-medium text-slate-700">{label}<span className="mt-1 flex items-center gap-2"><input name={name} required inputMode="decimal" defaultValue={String(Number(value))} className="w-28 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal tabular-nums" /><span className="font-normal text-slate-500">{unit}</span></span></label>;
  // The usual choices, plus the company's own value if it is another one.
  const deviation = (name: string, label: string, value: unknown) => <label className="block text-sm font-medium text-slate-700">{label}<select name={name} defaultValue={String(Number(value))} className={`${field} font-normal`}>{[...new Set([0, 1, 2, 3, 5, 10, Number(value)])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v ? `Up to ${v}% is OK` : "Exact match"}</option>)}</select></label>;
  const who = (name: string, label: string, value: string, first: string) => <label className="block text-sm font-medium text-slate-700">{label}<select name={name} defaultValue={value} className={`${field} font-normal`}>{APPROVAL_CHOICES.map((o) => <option key={o.key} value={o.key}>{o.label.replace(/^A manager/, first)}</option>)}</select></label>;
  const tick = (name: string, label: string, on: boolean) => <label className="flex items-center gap-2 text-sm text-slate-800"><input type="checkbox" name={name} defaultChecked={on} className="h-4 w-4" />{label}</label>;
  return (
    <div className="max-w-5xl space-y-5">
      <InvoiceHeader access={access} active="settings" intro="Your company's own rules. Only Finance sees this page." />
      <Notice msg={sp.msg} error={sp.error} />
      <form key={JSON.stringify(s)} action={saveInvoiceSettings} className="space-y-5">
        <section className={`${card} space-y-3`}><h2 className="font-semibold text-slate-900">How exactly must an invoice match the order?</h2><div className="flex flex-wrap gap-6">{deviation("pricePct", "Price", s.pricePct)}{num("priceMax", "But never more than, per line", s.priceMax, c)}{deviation("qtyPct", "Quantity", s.qtyPct)}{num("rounding", "Rounding on the total", s.rounding, c)}</div><p className="text-sm text-slate-500">Inside these limits the invoice goes straight to &quot;To pay&quot; and nobody is asked. A higher price or quantity above them goes to the buyer. A lower price is always paid as invoiced. If it is lower by more than the limit, the buyer also corrects the price on the order. With &quot;Exact match&quot; for the price, every difference counts and the amount per line is not used.</p></section>
        <section className={`${card} space-y-3`}><h2 className="font-semibold text-slate-900">Larger differences</h2><div className="flex flex-wrap gap-6">{num("buyerMax", "The buyer may accept up to", s.buyerMax, `${c} per invoice`)}<div className="w-80">{who("aboveBuyer", "Above that", s.aboveBuyer, "The buyer's manager")}</div></div><p className="text-sm text-slate-500">The own manager of each person is set by your company admin under Settings, Users. The company admin can always decide.</p></section>
        <section className={`${card} space-y-3`}><h2 className="font-semibold text-slate-900">Invoices without a PO</h2><div className="w-80">{who("withoutPo", "For example electricity or rent, approved by", s.withoutPo, "A manager")}</div><p className="text-sm text-slate-500">Finance chooses the manager on each invoice.</p></section>
        <section className={`${card} space-y-3`}><h2 className="font-semibold text-slate-900">Which orders need a goods receipt?</h2><div className="flex flex-wrap gap-6">{tick("receiptGoods", "Goods", s.receiptGoods)}{tick("receiptServices", "Services (somebody confirms the work is done)", s.receiptServices)}</div><p className="text-sm text-slate-500">Without a tick, the invoice is only compared with the order. An order line counts as a service when its unit is a time or a service, for example hour, day, month or service.</p></section>
        <section className={`${card} space-y-3`}><h2 className="font-semibold text-slate-900">Reading</h2>{tick("aiReading", "Read uploaded invoices with AI", s.aiReading)}<p className="text-sm text-slate-500">{invoiceReader() ? "Anthropic (Claude) reads the file. Finance checks every invoice before it is compared." : "Reading is not set up on this server yet, so invoices are typed by hand."}</p></section>
        <SubmitButton className={primary}>Save</SubmitButton>
      </form>
    </div>
  );
}
