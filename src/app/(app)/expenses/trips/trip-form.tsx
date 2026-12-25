"use client";

import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { useFormAction } from "@/components/use-form-action";
import type { FormState } from "../actions";

type Line = { typeId: string; note: string; amount: string };
export type TripValue = { id?: string; title: string; startsOn: string; endsOn: string; advanceAsked: string; estimates: Line[] };
const input = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const num = (v: string) => Number(v.replace(",", ".")) || 0;

export function TripForm({ action, value, types, currency, approvalAbove, advanceMax }: {
  action: (p: FormState, fd: FormData) => Promise<FormState>; value: TripValue; types: { id: string; name: string }[]; currency: string; approvalAbove: number | null; advanceMax: number | null;
}) {
  const { state, onSubmit, pending } = useFormAction(action, {} as FormState);
  const [lines, setLines] = useState(value.estimates), [advance, setAdvance] = useState(value.advanceAsked);
  const set = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const money = (v: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(v);
  const total = lines.reduce((s, l) => s + (l.typeId ? num(l.amount) : 0), 0), approval = num(advance) > 0 || (approvalAbove !== null && (approvalAbove === 0 || total > approvalAbove));
  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      {value.id && <input type="hidden" name="id" value={value.id} />}
      <input type="hidden" name="estimates" value={JSON.stringify(lines)} />
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">{state.error}</p>}
      <label className="block font-medium text-slate-700">Where to and why<input name="title" required maxLength={120} defaultValue={value.title} placeholder="e.g. Customer visit in Munich" className={`${input} mt-1 block w-full`} /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="font-medium text-slate-700">First day<DateInput name="startsOn" required defaultValue={value.startsOn} className={`${input} mt-1 block w-full`} /></label>
        <label className="font-medium text-slate-700">Last day<DateInput name="endsOn" required defaultValue={value.endsOn} className={`${input} mt-1 block w-full`} /></label>
      </div>
      <fieldset>
        <legend className="font-medium text-slate-700">Costs you expect, in {currency}</legend>
        {lines.map((l, i) => (
          <div key={i} className="mt-2 flex flex-wrap items-center gap-2">
            <select value={l.typeId} onChange={(e) => set(i, { typeId: e.target.value })} aria-label={`Type of cost ${i + 1}`} className={`${input} w-44`}><option value="">Type…</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <input value={l.note} onChange={(e) => set(i, { note: e.target.value })} maxLength={150} placeholder="e.g. 2 nights" aria-label={`Note ${i + 1}`} className={`${input} min-w-32 flex-1`} />
            <input value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} inputMode="decimal" placeholder="0.00" aria-label={`Amount ${i + 1}`} className={`${input} w-28 tabular-nums`} />
            <button type="button" disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((_, j) => j !== i))} aria-label={`Remove cost ${i + 1}`} className="px-1 text-slate-500 hover:text-red-600 disabled:opacity-30">×</button>
          </div>
        ))}
        <div className="mt-2 flex items-center justify-between"><button type="button" onClick={() => setLines((x) => [...x, { typeId: "", note: "", amount: "" }])} className="text-blue-700 hover:underline">+ Add a cost</button><b className="tabular-nums text-slate-900">{money(total)}</b></div>
      </fieldset>
      {advanceMax !== null && <label className="block font-medium text-slate-700">Money in advance (optional, up to {money(advanceMax)})<input name="advanceAsked" value={advance} onChange={(e) => setAdvance(e.target.value)} inputMode="decimal" placeholder="0.00" className={`${input} mt-1 block w-40 tabular-nums`} /><span className="mt-1 block text-xs font-normal text-slate-500">Finance pays it before the trip and deducts it from your claim.</span></label>}
      <div className="flex flex-wrap items-center gap-3"><button disabled={pending} className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{pending ? "Saving…" : approval ? "Send for approval" : "Save trip"}</button><span className="text-slate-500">{approval ? "This trip needs approval before you book." : "This trip needs no approval."}</span></div>
    </form>
  );
}
