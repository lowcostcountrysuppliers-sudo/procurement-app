"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { DateInput } from "@/components/date-input";
import { Hint } from "@/components/hint";
import { useFormAction } from "@/components/use-form-action";
import { offerWarnings, priceAt, unitPrice, type Offer } from "@/lib/catalog-shared";
import { Picture } from "../picture";
import { removeFromBasket, sendRequest, setQuantity } from "../requests/actions";
import { HelpText } from "@/components/page-help";
import { APPROVAL_NOTE, APPROVAL_STEPS } from "@/lib/help";

type Line = { id: string; qty: number; offer: Offer; problem: string | null };
const field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900";
const money = (v: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(v);
const cents = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function EmployeeBasket({ lines, rates, currency, limit, approver, first, values, today, addresses }: {
  lines: Line[]; rates: Record<string, number>; currency: string; limit: number;
  approver: { name: string; admin: boolean }; first: string; values: { purpose: string; neededBy: string; shipTo: string }; today: string; addresses: { name: string; text: string }[];
}) {
  const { state, onSubmit, pending } = useFormAction(sendRequest, {}), [removing, run] = useTransition();
  const [shipTo, setShipTo] = useState(values.shipTo.replace(/\r\n/g, "\n")), [typed, setTyped] = useState<Record<string, string>>({});
  const rows = lines.map((l) => { const text = typed[l.id] ?? String(l.qty), qty = Number(text) > 0 ? Number(text) : 0, p = qty ? priceAt(l.offer, qty) : null; return { ...l, text, qty, p, sum: p ? cents(p.price * qty) : null }; });
  // Totals per currency, and one total in the company's currency for the limit.
  const totals = new Map<string, number>();
  for (const r of rows) if (r.sum !== null) totals.set(r.offer.currency!, (totals.get(r.offer.currency!) ?? 0) + r.sum);
  const known = [...totals.keys()].every((c) => rates[c] !== undefined), total = [...totals].reduce((a, [c, v]) => a + v * (rates[c] ?? 0), 0), foreign = totals.size > 1 || (totals.size === 1 && !totals.has(currency));
  const direct = limit > 0 && known && total > 0 && cents(total) <= limit;
  return (
    <form onSubmit={onSubmit} className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="text-base font-semibold text-slate-900">Your basket</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
              <Picture src={r.offer.imageUrl} name={r.offer.description} className="h-14 w-14" />
              <div className="min-w-40 flex-1">
                <Link href={`/catalog/shop/${r.offer.itemId}`} className="font-semibold text-slate-900 hover:underline">{r.offer.description}</Link>
                <p className="text-xs text-slate-500">{r.offer.supplierName} · {r.p ? `${unitPrice(r.p.price, r.offer.currency!)} / ${r.offer.unit}` : "no price"}{r.p?.contract && <span className="ml-1 whitespace-nowrap font-medium text-green-700">Contract price</span>}</p>
                {r.problem ? <p className="text-xs font-medium text-red-700">{r.problem}</p> : offerWarnings(r.offer, r.qty).map((w) => <p key={w} className="text-xs text-amber-700">{w}</p>)}
              </div>
              <span className="flex items-center gap-1.5 text-slate-500"><input name={`q_${r.id}`} type="number" min="0" step="any" required value={r.text} onChange={(e) => setTyped((x) => ({ ...x, [r.id]: e.target.value }))} onBlur={() => { if (r.qty && r.qty !== lines.find((l) => l.id === r.id)?.qty) void setQuantity(r.id, r.qty); }} aria-label={`Quantity of ${r.offer.description}`} className="w-20 rounded-md border border-slate-300 px-2 py-1.5 text-slate-900" /> {r.offer.unit}</span>
              <b className="w-24 text-right tabular-nums text-slate-900">{r.sum === null ? "–" : money(r.sum, r.offer.currency!)}</b>
              <button type="button" disabled={removing} onClick={() => run(() => removeFromBasket(r.id))} aria-label={`Remove ${r.offer.description}`} className="text-red-600 hover:underline disabled:opacity-60">Remove</button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-4">
          <p className="max-w-sm text-xs text-slate-500">Prices without tax. They come from the supplier&apos;s price list or contract and cannot be changed here.</p>
          <p className="text-right">{[...totals].map(([c, v]) => <b key={c} className="block text-xl tabular-nums text-slate-900">{money(v, c)}</b>)}{foreign && known && <span className="text-xs text-slate-500">about {money(total, currency)} in total</span>}</p>
        </div>
      </section>
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm font-medium text-slate-700">
        <h2 className="text-base font-semibold text-slate-900">Send your request</h2>
        <label className="block">What is it for?<textarea name="purpose" required rows={2} maxLength={200} defaultValue={values.purpose} placeholder="For example: safety equipment for the new team" className={field} /></label>
        <label className="block">Needed by (optional)<DateInput name="neededBy" min={today} defaultValue={values.neededBy} className={field} /></label>
        {addresses.length > 0 && <label className="block">Deliver to<select value={addresses.find((a) => a.text === shipTo)?.text ?? ""} onChange={(e) => setShipTo(e.target.value)} className={field}><option value="">Another address</option>{addresses.map((a) => <option key={a.name} value={a.text}>{a.name}</option>)}</select></label>}
        <label className="block">{addresses.length > 0 ? "Address" : "Deliver to"}<textarea name="shipTo" rows={3} maxLength={500} value={shipTo} onChange={(e) => setShipTo(e.target.value)} className={field} /></label>
        <p className="rounded-xl bg-blue-50 p-3 font-normal leading-relaxed text-blue-900">
          {direct ? <>This is a small request (up to {money(limit, currency)}), so it goes <b>straight to the buyer</b>. No approval is needed.</>
            : approver.admin ? <>You have no manager in the app yet, so it goes to <b>{approver.name}</b>. After the approval, the buyer orders it.</>
            : <>Goes to your manager <b>{approver.name}</b>. After the approval, the buyer orders it.</>}
        </p>
        {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 font-normal text-red-700">{state.error}</p>}
        <button disabled={pending || removing} className="w-full rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{pending ? "Sending…" : direct ? "Send to the buyer" : `Send to ${first}`}</button>
        <Hint wide label={<span className="font-medium text-blue-700">ⓘ What happens after I click?</span>}><HelpText help={{ title: "From the basket to the order", steps: APPROVAL_STEPS, note: APPROVAL_NOTE }} extra={limit > 0 ? `Requests up to ${money(limit, currency)} go straight to the buyer.` : undefined} /></Hint>
      </section>
    </form>
  );
}
