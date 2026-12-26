"use client";

import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { useFormAction } from "@/components/use-form-action";
import { cents, LIMIT_PER, PAID_WITH, unitLabel, type LimitPer } from "@/lib/expense-rules";
import type { FormState } from "./actions";

type Type = { id: string; name: string; limit: number | null; per: LimitPer; guests: boolean; car: boolean };
type Opt = { value: string; label: string };
export type ExpenseValue = {
  id?: string; typeId: string; merchant: string; amount: string; currencyCode: string; spentOn: string; vat: { code: string; amount: string }[]; paidWith: string; units: string; guests: string; reason: string; note: string;
  privateAmount: string; costCentreId: string; projectNo: string; tripId: string; distance: string; fromPlace: string; toPlace: string; unsure: string[];
};
const input = "mt-1 block w-full rounded-md border bg-white px-3 py-2 text-sm";
const num = (v: string) => Number(v.replace(",", ".")) || 0;

export function ExpenseForm({ action, value, types, currencies, currency, taxCodes, costCentres, trips, cards, rate, unit, hasReceipt, hasNext, children }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>; value: ExpenseValue; types: Type[]; currencies: Opt[]; currency: string; taxCodes: { id: string; label: string; rate: number }[] | null;
  costCentres: Opt[]; trips: Opt[]; cards: boolean; rate: number; unit: string; hasReceipt: boolean; hasNext: boolean; children?: React.ReactNode;
}) {
  const { state, onSubmit, pending } = useFormAction(action, {} as FormState);
  const [v, setV] = useState(value), [unsure, setUnsure] = useState(new Set(value.unsure));
  const pick = (k: keyof ExpenseValue) => (value: string) => { setV((x) => ({ ...x, [k]: value })); setUnsure((u) => { const n = new Set(u); n.delete(k); return n; }); };
  const set = (k: keyof ExpenseValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => pick(k)(e.target.value);
  const type = types.find((t) => t.id === v.typeId), car = !!type?.car;
  const money = (n: number, c = v.currencyCode) => new Intl.NumberFormat("en-GB", { style: "currency", currency: c }).format(n);
  const look = (k: string) => `${input} ${unsure.has(k) ? "border-amber-400 bg-amber-50" : "border-slate-300"}`;
  const hint = (k: string) => unsure.has(k) && <span className="mt-1 block text-xs text-amber-800">Not sure, please check</span>;
  const setVat = (i: number, p: Partial<{ code: string; amount: string }>) => { setV((x) => ({ ...x, vat: x.vat.map((l, j) => (j === i ? { ...l, ...p } : l)) })); setUnsure((u) => { const n = new Set(u); n.delete("vat"); return n; }); };
  const rateOf = (code: string) => (code.startsWith("r:") ? Number(code.slice(2)) : (taxCodes ?? []).find((t) => t.id === code)?.rate ?? 0);
  const vat = v.vat.filter((l) => l.code && num(l.amount)).map((l) => ({ rate: rateOf(l.code), amount: num(l.amount), taxCodeId: l.code.startsWith("r:") ? null : l.code }));
  const vatSum = cents(vat.reduce((s, l) => s + l.amount, 0)), own = num(v.amount) - num(v.privateAmount);
  // The limit is in company currency, so the live hint only appears for receipts in that currency.
  const allowed = type?.limit != null ? type.limit * (type.per === "NIGHT" || type.per === "PERSON" ? Math.max(1, num(v.units)) : 1) : null;
  const over = allowed !== null && v.currencyCode === currency && own > allowed ? own - allowed : 0;
  const more = !!(value.privateAmount || value.costCentreId || value.projectNo);

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <input type="hidden" name="vat" value={JSON.stringify(vat)} />
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">{state.error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="font-medium text-slate-700">Type
          <select name="typeId" required value={v.typeId} onChange={set("typeId")} className={look("typeId")}><option value="">Choose…</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          {type?.limit != null && <span className="mt-1 block text-xs font-normal text-slate-500">Limit: {money(type.limit, currency)} {LIMIT_PER.find((l) => l.key === type.per)!.label}</span>}{hint("typeId")}
        </label>
        <label className="font-medium text-slate-700">Date
          <DateInput name="spentOn" required value={v.spentOn} onValue={pick("spentOn")} className={look("spentOn")} />{hint("spentOn")}
        </label>
        {car ? (
          <>
            <label className="font-medium text-slate-700">From<input name="fromPlace" required maxLength={150} value={v.fromPlace} onChange={set("fromPlace")} placeholder="e.g. Office Izmir" className={look("fromPlace")} /></label>
            <label className="font-medium text-slate-700">To<input name="toPlace" required maxLength={150} value={v.toPlace} onChange={set("toPlace")} placeholder="e.g. Acme, Manisa, and back" className={look("toPlace")} /></label>
            <label className="font-medium text-slate-700">Distance in {unitLabel(unit)}<input name="distance" required inputMode="decimal" value={v.distance} onChange={set("distance")} className={look("distance")} /></label>
            <p className="self-end pb-2 text-slate-700">{rate > 0 ? <>× {money(rate, currency)} per {unit === "mile" ? "mile" : "km"} = <b>{money(num(v.distance) * rate, currency)}</b></> : "Finance has not set the rate for your own car yet."}</p>
          </>
        ) : (
          <>
            <label className="font-medium text-slate-700">Shop or company<input name="merchant" required maxLength={150} value={v.merchant} onChange={set("merchant")} className={look("merchant")} />{hint("merchant")}</label>
            <div className="flex gap-2">
              <label className="min-w-0 flex-1 font-medium text-slate-700">Total amount<input name="amount" required inputMode="decimal" value={v.amount} onChange={set("amount")} className={`${look("amount")} tabular-nums`} />{hint("amount")}</label>
              <label className="w-24 font-medium text-slate-700">Currency<select name="currencyCode" value={v.currencyCode} onChange={set("currencyCode")} className={look("currencyCode")}>{currencies.map((c) => <option key={c.value} value={c.value} title={c.label}>{c.value}</option>)}</select>{hint("currencyCode")}</label>
            </div>
            {(type?.per === "NIGHT" || type?.per === "PERSON") && type.limit != null && <label className="font-medium text-slate-700">{type.per === "NIGHT" ? "Nights" : "Persons, with you"}<input name="units" type="number" min={1} max={1000} value={v.units} onChange={set("units")} className={look("units")} /></label>}
            <label className="font-medium text-slate-700">Paid with
              <select name="paidWith" value={v.paidWith} onChange={set("paidWith")} className={look("paidWith")}>{PAID_WITH.filter((p) => cards || p.key !== "CARD").map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select>
              {v.paidWith !== "OWN" && <span className="mt-1 block text-xs font-normal text-slate-500">You do not get this back, because you did not pay it.</span>}
            </label>
          </>
        )}
      </div>

      {!car && taxCodes && (
        <fieldset className={`rounded-lg border p-3 ${unsure.has("vat") ? "border-amber-400 bg-amber-50" : "border-slate-200"}`}>
          <legend className="px-1 font-medium text-slate-700">VAT on the receipt</legend>
          {v.vat.map((l, i) => (
            <div key={i} className="mb-2 flex items-center gap-2">
              <select value={l.code} onChange={(e) => setVat(i, { code: e.target.value })} aria-label={`VAT rate ${i + 1}`} className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-2">
                <option value="">Rate…</option>{taxCodes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}{l.code.startsWith("r:") && <option value={l.code}>{l.code.slice(2)}% (no tax code for it)</option>}
              </select>
              <input value={l.amount} onChange={(e) => setVat(i, { amount: e.target.value })} inputMode="decimal" placeholder="VAT amount" aria-label={`VAT amount ${i + 1}`} className="w-28 rounded-md border border-slate-300 bg-white px-2 py-2 tabular-nums" />
              <button type="button" onClick={() => setV((x) => ({ ...x, vat: x.vat.filter((_, j) => j !== i) }))} aria-label={`Remove VAT ${i + 1}`} className="px-2 text-slate-500 hover:text-red-600">×</button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={() => setV((x) => ({ ...x, vat: [...x.vat, { code: "", amount: "" }] }))} className="text-blue-700 hover:underline">+ {v.vat.length ? "Another VAT rate" : "Add VAT"}</button>
            {vatSum > 0 && num(v.amount) > 0 && <span className="text-xs text-slate-600">{money(num(v.amount) - vatSum)} without VAT + {money(vatSum)} VAT = {money(num(v.amount))}</span>}
          </div>
          {hint("vat")}
        </fieldset>
      )}

      {type?.guests && <label className="block font-medium text-slate-700">Who was there and why?<textarea name="guests" rows={2} maxLength={500} value={v.guests} onChange={set("guests")} placeholder="e.g. Ann Lee and Tom Fox (Acme), new contract" className={look("guests")} /></label>}
      <label className="block font-medium text-slate-700">{car ? "Why did you drive?" : "Note (optional)"}<input name="note" required={car} maxLength={500} value={v.note} onChange={set("note")} placeholder={car ? "e.g. customer visit" : ""} className={look("note")} /></label>
      {!car && (
        <label className="block font-medium text-slate-700">Explanation
          <span className="font-normal text-slate-500">{over > 0 ? `, needed: ${money(over, currency)} over the limit` : !hasReceipt ? ", needed if you have no receipt" : ", only needed above the limit"}</span>
          <textarea name="reason" rows={over > 0 ? 2 : 1} maxLength={500} value={v.reason} onChange={set("reason")} className={`${look("reason")} ${over > 0 && !v.reason ? "border-amber-400" : ""}`} />
        </label>
      )}
      {trips.length > 0 && <label className="block font-medium text-slate-700">Trip<select name="tripId" value={v.tripId} onChange={set("tripId")} className={look("tripId")}><option value="">No trip</option>{trips.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>}
      <details open={more} className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer font-medium text-slate-700">{car ? "Cost centre and project" : "Private part, cost centre, project"}</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          {!car && <label className="font-medium text-slate-700">Private part<input name="privateAmount" inputMode="decimal" value={v.privateAmount} onChange={set("privateAmount")} placeholder="0.00" className={look("privateAmount")} /><span className="mt-1 block text-xs font-normal text-slate-500">Not paid back, e.g. a minibar</span></label>}
          {costCentres.length > 0 && <label className="font-medium text-slate-700">Cost centre<select name="costCentreId" value={v.costCentreId} onChange={set("costCentreId")} className={look("costCentreId")}><option value="">None</option>{costCentres.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>}
          <label className="font-medium text-slate-700">Project<input name="projectNo" maxLength={60} value={v.projectNo} onChange={set("projectNo")} className={look("projectNo")} /></label>
        </div>
      </details>
      {!car && !hasReceipt && <label className="block font-medium text-slate-700">Receipt (photo or PDF)<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></label>}
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={pending} name="next" value="" className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{pending ? "Saving…" : "Save"}</button>
        {hasNext && <button disabled={pending} name="next" value="1" className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Save and check the next one</button>}
        {children}
      </div>
    </form>
  );
}
