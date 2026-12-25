"use client";

import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { useFormAction } from "@/components/use-form-action";
import { addPrice, saveItem } from "./actions";

type Opt = { value: string; label: string };
const ic = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900";
const label = "block text-sm text-slate-700";
const save = "rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60";

export function ItemForm({ values, suppliers, categories, currencies, today }: { values: Record<string, string>; suppliers?: (Opt & { currency: string })[]; categories: Opt[]; currencies: string[]; today: string }) {
  const { state, onSubmit, pending } = useFormAction(saveItem, {});
  const [currency, setCurrency] = useState(suppliers?.find((s) => s.value === values.supplierId)?.currency || "EUR");
  const field = (name: string, text: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, cls = "") => <label className={`${label} ${cls}`}>{text}<input name={name} defaultValue={values[name] ?? ""} className={ic} {...extra} /></label>;
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {suppliers && <label className={label}>Supplier *<select name="supplierId" required defaultValue={values.supplierId ?? ""} onChange={(e) => { const c = suppliers.find((s) => s.value === e.target.value)?.currency; if (c) setCurrency(c); }} className={ic}><option value="">Choose a supplier…</option>{suppliers.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>}
        {field("supplierPartNo", "Supplier part number *", { required: true, maxLength: 60 })}
        {field("erpPartNo", "ERP part number (your own)", { maxLength: 60 })}
        {field("description", "Description *", { required: true, maxLength: 500 }, "sm:col-span-2")}
        {field("unit", "Unit *", { required: true, maxLength: 10 })}
        <label className={label}>Category<select name="categoryId" defaultValue={values.categoryId ?? ""} className={ic}><option value="">–</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
        {field("manufacturer", "Manufacturer", { maxLength: 100 })}
        {field("manufacturerPartNo", "Manufacturer part number", { maxLength: 60 })}
        {field("minQty", "Minimum order quantity", { type: "number", min: 0, step: "any" })}
        {field("packSize", "Sold in packs of", { type: "number", min: 0, step: "any" })}
        {field("leadTimeDays", "Delivery time (days)", { type: "number", min: 1, max: 1000, step: 1 })}
        {field("link", "Link to the product page", { maxLength: 1000, placeholder: "https://" }, "sm:col-span-3")}
        {field("imageUrl", "Web address of a picture", { maxLength: 1000, placeholder: "https://…/picture.jpg" }, "sm:col-span-3")}
        <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-3"><input type="checkbox" name="isPreferred" defaultChecked={values.isPreferred === "true"} className="h-4 w-4" /> ★ Preferred: employees see this item first</label>
      </div>
      {!values.id && <PriceFields currencies={currencies} currency={currency} setCurrency={setCurrency} today={today} />}
      <button disabled={pending} className={save}>{pending ? "Saving…" : values.id ? "Save changes" : "Add item"}</button>
    </form>
  );
}

function PriceFields({ currencies, currency, setCurrency, today, min }: { currencies: string[]; currency: string; setCurrency: (c: string) => void; today: string; min?: string }) {
  const [rows, setRows] = useState([0]);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <label className={label}>Price per unit *<input name="price" type="number" min="0" step="any" required className={ic} /></label>
        <label className={label}>Currency<select name="currencyCode" value={currency} onChange={(e) => setCurrency(e.target.value)} className={ic}>{currencies.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className={label}>Valid from<DateInput name="validFrom" defaultValue={today} min={min} required className={ic} /></label>
        <label className={label}>Last day (optional)<DateInput name="validTo" className={ic} /></label>
      </div>
      <div className="space-y-2 text-sm text-slate-700">
        <p>Quantity prices (optional)</p>
        {rows.map((k) => <div key={k} className="flex flex-wrap items-center gap-2">From <input name="breakQty" type="number" min="0" step="any" aria-label="From quantity" className={`${ic} mt-0! w-28!`} /> the price is <input name="breakPrice" type="number" min="0" step="any" aria-label="Price from this quantity" className={`${ic} mt-0! w-28!`} /></div>)}
        {rows.length < 10 && <button type="button" onClick={() => setRows((r) => [...r, r.length])} className="text-blue-700 hover:underline">+ Another quantity</button>}
      </div>
    </div>
  );
}

export function PriceForm({ id, currencies, currency: first, today }: { id: string; currencies: string[]; currency: string; today: string }) {
  const { state, onSubmit, pending } = useFormAction(addPrice, {}), [currency, setCurrency] = useState(first);
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <PriceFields currencies={currencies} currency={currency} setCurrency={setCurrency} today={today} min={today} />
      <button disabled={pending} className={save}>{pending ? "Saving…" : "Save new price"}</button>
    </form>
  );
}
