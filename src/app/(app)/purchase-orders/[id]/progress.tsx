import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { taxWord } from "@/lib/tax";
import { formatDate, formatMoney } from "@/lib/po";
import type { poProgress } from "@/lib/receipts";
import { INVOICE_STATUS } from "@/lib/invoice-match";
import { Bar, card, primary, qty, secondary } from "../../goods-receipt/ui";
import { poAction } from "../actions";

type Progress = Awaited<ReturnType<typeof poProgress>>;
type Codes = Map<number, string>;

export function ProgressCards({ p }: { p: Progress }) {
  const { po, invoices } = p, live = p.receipts.filter((r) => !r.cancelledAt), last = live.at(-1), waiting = p.openInvoices.find((i) => i.status !== "PAID");
  const box = (label: string, value: number, note: React.ReactNode) => <div className={card}><p className="text-sm font-semibold text-slate-900">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{formatMoney(value, po.currencyCode)}</p><p className="text-sm text-slate-500">{note}</p></div>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {box("Ordered", Number(po.netTotal), `${po.lines.length} line${po.lines.length === 1 ? "" : "s"}, without ${taxWord(po.company.countryCode)}`)}
      {box("Arrived in good order", p.arrivedValue, last ? `${last.number}, ${formatDate(last.receivedOn)}${live.length > 1 ? ` and ${live.length - 1} more` : ""}` : p.any ? "" : "Nothing yet")}
      {box("On invoices", p.invoicedValue, `${invoices.length || "No"} invoice${invoices.length === 1 ? "" : "s"}`)}
      {box("Paid", p.paidValue, !invoices.length ? "" : waiting ? `${waiting.number}: ${INVOICE_STATUS[waiting.status].label.toLowerCase()}` : "Everything is paid")}
    </div>
  );
}

export function DeliveriesAndInvoices({ p, codes, receive, manage, seeInvoices }: { p: Progress; codes: Codes; receive: boolean; manage: boolean; seeInvoices: boolean }) {
  const { po, lines } = p, open = !["CLOSED", "CANCELLED"].includes(po.status), live = p.receipts.filter((r) => !r.cancelledAt), waits = lines.some((l) => l.open > 0);
  const state = (l: Progress["lines"][number]) => {
    if (!l.needs) return <span className="text-slate-500">No receipt needed</span>;
    if (l.open > 0) return po.noMoreAt ? <span className="text-slate-500">Will not come</span> : <span className="text-amber-700">{qty(l.open)} open</span>;
    const late = l.dueDate && l.last ? Math.round((l.last.getTime() - l.dueDate.getTime()) / 86_400_000) : 0;
    return late > 0 ? <span className="text-red-700">{late} day{late === 1 ? "" : "s"} late</span> : <span className="text-green-700">{l.dueDate ? "On time" : "Arrived"}</span>;
  };
  return (
    <section id="deliveries" className={`${card} space-y-4 text-sm`}>
      <h2 className="font-semibold text-slate-900">Deliveries and invoices</h2>
      <div className="overflow-x-auto"><table className="w-full text-left">
        <thead className="text-xs text-slate-500"><tr>{["Item", "Ordered", "Arrived", "Still open", "On invoices", "Agreed date", ""].map((h, i) => <th key={i} className="whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">{lines.map((l) => (
          <tr key={l.id} className="align-top">
            <td className="py-3 pr-4"><b className="font-semibold text-slate-900">{l.description}</b><span className="block text-slate-500">{l.itemNo ?? `Line ${l.lineNo}`}</span>{codes.get(l.lineNo) && <span className="block text-xs text-slate-500">{codes.get(l.lineNo)}</span>}</td>
            <td className="whitespace-nowrap py-3 pr-4 tabular-nums">{qty(l.ordered)} {l.uom}</td>
            <td className="py-3 pr-4 tabular-nums">{l.needs ? <>{qty(l.good)}<Bar part={l.good / l.ordered} />{l.damaged > 0 && <span className="text-xs text-red-700">{qty(l.damaged)} damaged or wrong</span>}</> : "–"}</td>
            <td className={`py-3 pr-4 tabular-nums ${l.open ? "font-semibold text-slate-900" : ""}`}>{qty(l.open)}</td><td className="py-3 pr-4 tabular-nums">{qty(l.invoiced)}</td>
            <td className="whitespace-nowrap py-3 pr-4">{formatDate(l.dueDate) || "–"}</td><td className="whitespace-nowrap py-3 font-medium">{state(l)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {(live.length > 0 || p.invoices.length > 0) && (
        <div className="grid gap-4 border-t border-slate-100 pt-3 sm:grid-cols-2">
          <div><p className="text-slate-500">Goods receipts</p><ul>{live.map((r) => <li key={r.id}>{receive ? <Link href={`/goods-receipt/${r.id}`} className="font-medium text-blue-700 hover:underline">{r.number}</Link> : r.number}, {formatDate(r.receivedOn)}</li>)}{!live.length && <li>None yet</li>}</ul></div>
          <div><p className="text-slate-500">Invoices</p><ul>{p.invoices.map((i) => <li key={i.id}>{seeInvoices ? <Link href={`/invoices/${i.id}`} className="font-medium text-blue-700 hover:underline">{i.number}</Link> : i.number}, {INVOICE_STATUS[i.status].label.toLowerCase()}</li>)}{!p.invoices.length && <li>None yet</li>}</ul></div>
        </div>
      )}
      {open && (receive || manage) && (
        <div className="flex flex-wrap gap-2">
          {receive && waits && !po.noMoreAt && ["SENT", "ACKNOWLEDGED"].includes(po.status) && <Link href={`/goods-receipt/order/${po.id}`} className={primary}>Receive goods</Link>}
          {manage && (po.noMoreAt || waits) && <form action={poAction}><input type="hidden" name="id" value={po.id} /><input type="hidden" name="op" value={po.noMoreAt ? "more_comes" : "no_more"} /><SubmitButton className={secondary} title={po.noMoreAt ? undefined : "Use this when the supplier will not deliver the rest. You only pay for what arrived."}>{po.noMoreAt ? "More will come after all" : "Nothing more will come"}</SubmitButton></form>}
        </div>
      )}
      <p className="text-slate-500">{po.noMoreAt && open ? `Nothing more is expected since ${formatDate(po.noMoreAt)}. Invoices are only paid for what arrived. ` : ""}{open ? "The order closes by itself when everything has arrived and is paid. " : ""}Only your company sees this.</p>
    </section>
  );
}
