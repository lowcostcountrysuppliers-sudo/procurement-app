"use client";

import { useEffect, useState } from "react";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { useFormAction } from "@/components/use-form-action";
import { invoiceAction, saveInvoice, type DraftState } from "../actions";
import { Suggest } from "../suggest";

type Opt = { value: string; label: string };
type Line = { description: string; itemNo: string; supplierPartNo: string; quantity: string; uom: string; lineTotal: string; order: string; categoryId: string; glAccountId: string; costCentreId: string; departmentId: string; projectNo: string };
type Value = {
  kind: "INVOICE" | "CREDIT_NOTE"; supplierId: string; supplierText: string; printedSupplier: string; number: string; invoiceDate: string; dueOn: string; currencyCode: string; net: string; vat: string; total: string;
  withoutPo: boolean; approverId: string; creditForId: string; notDouble: boolean; note: string; lines: Line[];
};
type Orders = { pos: { id: string; number: string; currency: string; closed: boolean; days: number | null; lines: { no: number; label: string }[] }[]; invoices: { id: string; label: string }[] };
const EMPTY: Line = { description: "", itemNo: "", supplierPartNo: "", quantity: "1", uom: "", lineTotal: "", order: "", categoryId: "", glAccountId: "", costCentreId: "", departmentId: "", projectNo: "" };
const cents = (v: number) => Math.round((v + Math.sign(v) * 1e-9) * 100) / 100;
const card = "rounded-2xl border border-slate-200 bg-white p-5";

// Finance checks what the app read, with the invoice beside it. Yellow fields need a second look.
export function DraftForm({ id, value, options, unsure, read, printedOrders, canRead, deletable, needsApprover, thenFinance, tax }: {
  id: string; value: Value; unsure: string[]; read: boolean; printedOrders: string; canRead: boolean; deletable: boolean; needsApprover: boolean; thenFinance: boolean; tax: string; // "VAT" or "sales tax"
  options: { currencies: string[]; categories: Opt[]; glAccounts: Opt[]; costCentres: Opt[]; departments: Opt[]; approvers: Opt[] };
}) {
  const [v, setV] = useState(value), [orders, setOrders] = useState<Orders | null>(null), [seen, setSeen] = useState<Set<string>>(new Set());
  const { state, onSubmit, pending } = useFormAction(saveInvoice, {} as DraftState);
  const set = <K extends keyof Value>(k: K, x: Value[K]) => { setV((o) => ({ ...o, [k]: x })); setSeen((s) => new Set(s).add(k)); };
  const line = (i: number, change: Partial<Line>) => setV((o) => ({ ...o, lines: o.lines.map((l, j) => (j === i ? { ...l, ...change } : l)) }));
  useEffect(() => {
    if (!v.supplierId) return;
    let live = true;
    fetch(`/invoices/suggest?kind=orders&supplier=${v.supplierId}`).then((r) => (r.ok ? r.json() : null)).then((x) => { if (live) setOrders(x as Orders | null); }).catch(() => {});
    return () => { live = false; };
  }, [v.supplierId]);
  const credit = v.kind === "CREDIT_NOTE", list = v.supplierId ? orders : null, check = (k: string, field: string) => unsure.includes(k) && !seen.has(field);
  const f = (yellow: boolean) => `mt-1 block w-full rounded-md border px-3 py-2 text-sm ${yellow ? "border-amber-500 bg-amber-50" : "border-slate-300 bg-white"}`;
  const label = "block text-sm font-medium text-slate-700", num = (x: string) => (x.trim() ? Number(x) : null), sum = cents(v.lines.reduce((a, l) => a + (Number(l.lineTotal) || 0), 0)), net = num(v.net), vat = num(v.vat), total = num(v.total);
  const money = (x: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: v.currencyCode }).format(x);
  const linesOk = net === null || !v.lines.length || Math.abs(sum - net) < 0.021, sumOk = net === null || vat === null || total === null || Math.abs(net + vat - total) < 0.021;
  const pick = (name: keyof Line, i: number, opts: Opt[], text: string) => opts.length > 0 && <label className="block text-xs text-slate-500">{text}<select value={v.lines[i][name]} onChange={(e) => line(i, { [name]: e.target.value })} className="mt-0.5 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"><option value="">–</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
  // Choosing an order also gives the day to pay by, when it is still empty.
  const connect = (i: number, order: string) => {
    line(i, { order });
    const po = list?.pos.find((p) => p.id === order.split("|")[0]);
    if (po && po.days !== null && !v.dueOn && v.invoiceDate) set("dueOn", new Date(Date.parse(v.invoiceDate) + po.days * 86_400_000).toISOString().slice(0, 10));
  };
  return (
    <>
    <form onSubmit={onSubmit} className="space-y-5">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="data" value={JSON.stringify(v)} />
      {read && <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-slate-800"><b>Please compare with the invoice.</b> The app read it for you.{unsure.length > 0 ? " It is not sure about the yellow fields." : " It is sure about every field."}{unsure.includes("kind") && <b className="text-red-700"> This does not look like an invoice. Is it a delivery note or an order confirmation? Then delete it.</b>}</p>}
      {unsure.includes("down_payment") && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800"><b>This is a down payment.</b> Nothing has arrived yet, so it is not compared with the order. Choose the manager who confirms it. When the final invoice comes, check that the down payment was taken off.</p>}
      <section className={`${card} grid gap-4 sm:grid-cols-2 lg:grid-cols-3`}>
        <label className={label}>What is it?<select value={v.kind} onChange={(e) => set("kind", e.target.value as Value["kind"])} className={f(check("kind", "kind"))}><option value="INVOICE">Invoice</option><option value="CREDIT_NOTE">Credit note</option></select></label>
        <div className="sm:col-span-2"><Suggest kind="supplier" label="Supplier" placeholder="Type a name or number" value={v.supplierId} text={v.supplierText} unsure={check("supplier", "supplierId") || !v.supplierId} onPick={(s) => set("supplierId", s?.value ?? "")} />{!v.supplierId && v.printedSupplier && <p className="mt-1 text-xs text-slate-500">On the invoice: {v.printedSupplier}. Not in the list? A buyer adds new suppliers in Supplier Master.</p>}</div>
        <label className={label}>{credit ? "Credit note number" : "Invoice number"}<input value={v.number} onChange={(e) => set("number", e.target.value)} maxLength={60} className={f(check("number", "number"))} /></label>
        <label className={label}>Invoice date<DateInput value={v.invoiceDate} onValue={(d) => set("invoiceDate", d)} className={f(check("date", "invoiceDate"))} /></label>
        {!credit && <label className={label}>Pay by<DateInput value={v.dueOn} onValue={(d) => set("dueOn", d)} className={f(check("due_date", "dueOn") || (read && !v.dueOn))} /></label>}
        {credit && <label className={label}>For which invoice?<select value={v.creditForId} onChange={(e) => set("creditForId", e.target.value)} className={f(false)}><option value="">Not for one invoice</option>{list?.invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>}
      </section>
      <section className={`${card} space-y-4`}>
        {!credit && <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2"><input type="radio" checked={!v.withoutPo} onChange={() => set("withoutPo", false)} className="h-4 w-4" />For a purchase order</label>
          <label className="flex items-center gap-2"><input type="radio" checked={v.withoutPo} onChange={() => set("withoutPo", true)} className="h-4 w-4" />Without an order, for example electricity or rent</label>
        </div>}
        {!credit && v.withoutPo && needsApprover && <label className={`${label} max-w-md`}>Who confirms it?<select value={v.approverId} onChange={(e) => set("approverId", e.target.value)} className={f(false)}><option value="">Choose a manager</option>{options.approvers.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select><span className="mt-1 block text-xs font-normal text-slate-500">{thenFinance ? "After that, Finance confirms it too." : "After that, it goes to the payment list."}</span></label>}
        {!credit && !v.withoutPo && printedOrders && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">The invoice names order {printedOrders}. There is no sent order with this number for the supplier. Please choose the lines of the order yourself, or ask the buyer.</p>}
        {!credit && !v.withoutPo && list && !list.pos.length && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">There is no sent order for this supplier. Choose &quot;Without an order&quot;, or ask the buyer.</p>}
        <div className="space-y-4">
          {v.lines.map((l, i) => {
            const q = Number(l.quantity), t = Number(l.lineTotal), missing = !credit && !v.withoutPo && !l.order && !!list?.pos.length;
            return (
              <fieldset key={i} className="rounded-xl border border-slate-200 p-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_5rem_7rem_2rem]">
                  <label className="col-span-2 block text-xs text-slate-500 sm:col-span-1">Text on the invoice<input value={l.description} onChange={(e) => line(i, { description: e.target.value })} maxLength={500} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900" /></label>
                  <label className="block text-xs text-slate-500">Quantity<input type="number" step="any" min="0" value={l.quantity} onChange={(e) => line(i, { quantity: e.target.value })} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm tabular-nums text-slate-900" /></label>
                  <label className="block text-xs text-slate-500">Unit<input value={l.uom} onChange={(e) => line(i, { uom: e.target.value })} maxLength={10} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900" /></label>
                  <label className="block text-xs text-slate-500">Without {tax}<input type="number" step="any" value={l.lineTotal} onChange={(e) => line(i, { lineTotal: e.target.value })} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-right text-sm tabular-nums text-slate-900" />{q > 0 && t !== 0 && <span className="mt-0.5 block text-right">{Number((t / q).toFixed(4))} each</span>}</label>
                  <button type="button" aria-label={`Remove line ${i + 1}`} title="Remove this line" onClick={() => setV({ ...v, lines: v.lines.filter((_, j) => j !== i) })} className="mt-4 h-8 rounded-md text-slate-400 hover:bg-red-50 hover:text-red-700">✕</button>
                </div>
                {!credit && !v.withoutPo && <label className="mt-2 block text-xs text-slate-500">Line of the order<select value={l.order} onChange={(e) => connect(i, e.target.value)} className={`mt-0.5 block w-full rounded-md border px-2 py-1.5 text-sm text-slate-900 ${missing ? "border-amber-500 bg-amber-50" : "border-slate-300 bg-white"}`}><option value="">Not on an order (for example freight or rounding)</option>{l.order && !list?.pos.some((p) => l.order.startsWith(`${p.id}|`)) && <option value={l.order}>…</option>}{list?.pos.map((p) => <optgroup key={p.id} label={`${p.number}${p.closed ? " (closed)" : ""}`}>{p.lines.map((x) => <option key={x.no} value={`${p.id}|${x.no}`}>{p.number} · {x.label}</option>)}</optgroup>)}</select></label>}
                {(credit || v.withoutPo) && <div className="mt-2 grid gap-2 sm:grid-cols-3">{pick("categoryId", i, options.categories, "Category")}{pick("glAccountId", i, options.glAccounts, "GL account")}{pick("costCentreId", i, options.costCentres, "Cost centre")}{pick("departmentId", i, options.departments, "Department")}<label className="block text-xs text-slate-500">Project number<input value={l.projectNo} onChange={(e) => line(i, { projectNo: e.target.value })} maxLength={60} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900" /></label></div>}
              </fieldset>
            );
          })}
        </div>
        <button type="button" onClick={() => setV({ ...v, lines: [...v.lines, { ...EMPTY, ...(v.withoutPo && v.lines.length ? (({ categoryId, glAccountId, costCentreId, departmentId, projectNo }) => ({ categoryId, glAccountId, costCentreId, departmentId, projectNo }))(v.lines.at(-1)!) : {}) }] })} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Add a line</button>
      </section>
      <section className={`${card} space-y-3`}>
        <div className="grid gap-4 sm:grid-cols-4">
          <label className={label}>Currency<select value={v.currencyCode} onChange={(e) => set("currencyCode", e.target.value)} className={f(check("currency", "currencyCode"))}>{options.currencies.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className={label}>Without {tax}<input type="number" step="0.01" value={v.net} placeholder={v.lines.length ? sum.toFixed(2) : ""} onChange={(e) => set("net", e.target.value)} className={`${f(check("net", "net"))} tabular-nums`} /></label>
          <label className={label}>{tax === "VAT" ? tax : "Sales tax"}<input type="number" step="0.01" value={v.vat} onChange={(e) => set("vat", e.target.value)} className={`${f(check("vat", "vat"))} tabular-nums`} /></label>
          <label className={label}>Total<input type="number" step="0.01" value={v.total} placeholder={vat !== null ? cents((net ?? sum) + vat).toFixed(2) : ""} onChange={(e) => set("total", e.target.value)} className={`${f(check("total", "total"))} font-semibold tabular-nums`} /></label>
        </div>
        {!linesOk && <p className="text-sm text-amber-800">The lines add up to {money(sum)}, the invoice says {money(net!)}. {money(cents(net! - sum))} is missing.</p>}
        {!sumOk && <p className="text-sm text-amber-800">The amount without {tax} and the {tax} are {money(cents(net! + vat!))} together, the total says {money(total!)}.</p>}
        {linesOk && sumOk && net !== null && total !== null && vat !== null && <p className="text-sm text-green-700">✓ The amounts add up.</p>}
        <label className={label}>Note (optional)<input value={v.note} onChange={(e) => set("note", e.target.value)} maxLength={1000} className={f(false)} /></label>
        {(v.notDouble || state.error?.startsWith("Possible double")) && <label className="flex items-center gap-2 text-sm font-medium text-slate-800"><input type="checkbox" checked={v.notDouble} onChange={(e) => set("notDouble", e.target.checked)} className="h-4 w-4" />This is not a double</label>}
      </section>
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state.saved && !state.error && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Saved. You can go on later.</p>}
      <div className="flex flex-wrap gap-2">
        <button name="op" value="check" disabled={pending} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">{pending ? "Working…" : credit ? "Correct, save the credit note" : v.withoutPo ? "Correct, send for approval" : "Correct, compare with the order"}</button>
        <button name="op" value="save" disabled={pending} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Save for later</button>
      </div>
    </form>
    {(canRead || deletable) && <form action={invoiceAction} className="flex gap-2"><input type="hidden" name="id" value={id} />
      {canRead && <SubmitButton name="op" value="read" className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Read again</SubmitButton>}
      {deletable && <SubmitButton name="op" value="delete" className="rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Delete</SubmitButton>}
    </form>}
    </>
  );
}
