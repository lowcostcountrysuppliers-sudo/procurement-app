"use client";
import { useState } from "react";
import { DateInput } from "@/components/date-input";

type Option = { id: string; name: string };
export type Values = { title: string; type: string; ownerId: string; companyId: string; supplierId: string; categoryId: string; itemNo: string; currencyCode: string; oldPrice: string; newPrice: string; yearlyQty: string; expected: string; achieved: string; startsOn: string; note: string };
const input = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900", label = "block text-sm text-slate-700";
const TYPES = [
  { key: "REDUCTION", name: "Cost reduction", text: "You pay less than before" },
  { key: "AVOIDANCE", name: "Cost avoidance", text: "You stopped a price increase" },
  { key: "CASH", name: "Better cash", text: "You pay later, the price is the same" },
];

// The fields of a saving. The expected saving is calculated while the user types.
export function SavingFields({ values, owners, companies, suppliers, categories, currencies, existing }: { values: Values; owners: Option[] | null; companies: Option[]; suppliers: Option[]; categories: Option[]; currencies: string[]; existing: boolean }) {
  const [v, setV] = useState(values);
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const pick = (k: keyof Values) => (value: string) => setV({ ...v, [k]: value });
  const cash = v.type === "CASH", avoid = v.type === "AVOIDANCE", all = v.oldPrice !== "" && v.newPrice !== "" && v.yearlyQty !== "";
  const result = (Number(v.oldPrice) - Number(v.newPrice)) * Number(v.yearlyQty), amount = (n: number) => `${v.currencyCode} ${n.toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
  const select = (name: keyof Values, text: string, options: Option[], empty?: string) => (
    <label className={label}>{text}<select name={name} value={v[name]} onChange={set(name)} className={input}>{empty !== undefined && <option value="">{empty}</option>}{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
  );
  const num = (name: keyof Values, text: string, placeholder?: string) => <label className={label}>{text}<input name={name} type="number" min="0" step="any" inputMode="decimal" value={v[name]} onChange={set(name)} placeholder={placeholder} className={input} /></label>;
  return (
    <div className="space-y-5">
      <label className={label}>Name of the saving *<input name="title" required maxLength={200} value={v.title} onChange={set("title")} placeholder="For example: new price for steel bracket" className={input} /></label>
      <fieldset><legend className="text-sm text-slate-700">Kind of saving</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-3">
          {TYPES.map((t) => (
            <label key={t.key} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${v.type === t.key ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-slate-200 hover:border-blue-300"}`}>
              <input type="radio" name="type" value={t.key} checked={v.type === t.key} onChange={set("type")} className="mt-0.5" /><span><span className="font-semibold text-slate-900">{t.name}</span><span className="block text-xs text-slate-600">{t.text}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {owners && select("ownerId", "Who works on it", owners)}
        {!existing && companies.length > 1 && select("companyId", "Company", companies)}
        {select("supplierId", "Supplier", suppliers, cash ? "Choose…" : "Any supplier")}
        {select("categoryId", "Category", categories, "No category")}
        {!cash && <label className={label}>Item number<input name="itemNo" maxLength={100} value={v.itemNo} onChange={set("itemNo")} placeholder="If it is one item" className={input} /></label>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {select("currencyCode", "Currency", currencies.map((c) => ({ id: c, name: c })))}
        {!cash && <>{num("oldPrice", avoid ? "Price the supplier asked for" : "Old price")}{num("newPrice", avoid ? "Price you agreed" : "New price")}{num("yearlyQty", "Quantity per year")}</>}
      </div>
      <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {num("expected", cash ? "Cash that stays in the bank" : "Expected saving per year", !cash && all && result > 0 ? `${Math.round(result)} (calculated)` : undefined)}
        <label className={label}>Valid from<DateInput name="startsOn" value={v.startsOn} onValue={pick("startsOn")} className={input} /></label>
        {existing && num("achieved", "Achieved, entered by hand", !cash && v.itemNo && v.oldPrice && v.newPrice ? "Calculated by the app" : undefined)}
      </div>
      {!cash && all && <p role="status" className={`rounded-lg px-3 py-2 text-sm ${result > 0 ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-800"}`}>{result > 0 ? <>The app calculates <b>{amount(result)}</b> per year from the prices and the quantity.{v.expected !== "" && Math.abs(Number(v.expected) - result) > 1 && " Your own amount in “Expected saving” is used instead. Empty the field to use the calculation."}</> : `The ${avoid ? "agreed" : "new"} price must be lower than the ${avoid ? "price the supplier asked for" : "old price"}.`}</p>}
      <label className={label}>Notes<textarea name="note" rows={3} maxLength={5000} value={v.note} onChange={set("note")} placeholder="What was agreed, and with whom" className={input} /></label>
    </div>
  );
}
