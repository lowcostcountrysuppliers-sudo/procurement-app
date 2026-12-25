"use client";

import { useActionState, useMemo, useState } from "react";
import { DateInput } from "@/components/date-input";
import { savePo, type PoFormState } from "./actions";

type Opt = { value: string; label: string };
export type PoFormData = {
  companies: { id: string; name: string; currencyCode: string; defaultShipTo: string; glRequired: boolean; costCentreRequired: boolean; taxCodes: { id: string; label: string; rate: number }[] }[];
  suppliers: { id: string; label: string; currencyCode: string; paymentTermId: string; incoterm: string; incotermPlace: string; termsTemplateId: string; warning?: string }[];
  currencies: Opt[];
  paymentTerms: Opt[];
  termsTemplates: { id: string; name: string; companyId: string; isDefault: boolean; body: string }[];
  canEditSettings: boolean;
  departments: { id: string; name: string; companyId: string }[];
  categories: (Opt & { glCode: string })[];
  glAccounts: { id: string; code: string; label: string; companyId: string }[];
  costCentres: { id: string; label: string; companyId: string }[];
  incoterms: string[];
  header: Record<string, string>;
  lines: Line[];
};
export type Line = {
  lineNo: string; itemNo: string; itemRevision: string; description: string; supplierPartNo: string; categoryId: string; drawingRefs: string;
  material: string; quantity: string; uom: string; unitPrice: string; taxCodeId: string; unitWeightKg: string; dueDate: string; projectNo: string; glAccountId: string; costCentreId: string;
};
export const emptyLine = (): Line => ({
  lineNo: "", itemNo: "", itemRevision: "", description: "", supplierPartNo: "", categoryId: "", drawingRefs: "", material: "",
  quantity: "1", uom: "pcs", unitPrice: "0", taxCodeId: "", unitWeightKg: "", dueDate: "", projectNo: "", glAccountId: "", costCentreId: "",
});

const ic = "mt-1 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600";
const money = (n: number, c: string) => { try { return new Intl.NumberFormat("en-GB", { style: "currency", currency: c }).format(n); } catch { return n.toFixed(2); } };

export function PoForm(p: PoFormData) {
  const [state, action, pending] = useActionState<PoFormState, FormData>(savePo, {});
  const [h, setH] = useState<Record<string, string>>(p.header);
  const [lines, setLines] = useState<Line[]>(p.lines.length ? p.lines : [emptyLine()]);
  const [allDelivery, setAllDelivery] = useState(() => {
    const ds = new Set(p.lines.map((l) => l.dueDate));
    return ds.size === 1 ? [...ds][0] : "";
  });
  const same = (k: "glAccountId" | "costCentreId") => { const v = new Set(p.lines.map((l) => l[k])); return v.size === 1 ? [...v][0] : ""; };
  const [allCodes, setAllCodes] = useState({ glAccountId: same("glAccountId"), costCentreId: same("costCentreId") });
  const [termsMode, setTermsMode] = useState(p.header.termsTemplateId ? p.header.termsTemplateId : p.header.termsText ? "custom" : "none");
  const set = (k: string, v: string) => setH((x) => ({ ...x, [k]: v }));
  const company = p.companies.find((c) => c.id === h.companyId) ?? p.companies[0];
  const supplierWarning = p.suppliers.find((s) => s.id === h.supplierId)?.warning;
  const taxRate = (id: string) => company?.taxCodes.find((t) => t.id === id)?.rate ?? 0;
  const templates = p.termsTemplates.filter((t) => t.companyId === company?.id);

  const glAccounts = p.glAccounts.filter((x) => x.companyId === company?.id);
  const costCentres = p.costCentres.filter((x) => x.companyId === company?.id);
  const codeLists = [
    { key: "glAccountId" as const, label: "GL account", list: glAccounts, required: !!company?.glRequired },
    { key: "costCentreId" as const, label: "Cost centre", list: costCentres, required: !!company?.costCentreRequired },
  ].filter((x) => x.list.length || x.required);
  // A category can bring its own GL account; an account chosen by hand is never overwritten.
  const pickCategory = (i: number, categoryId: string) => setLines((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    const gl = (id: string) => { const code = p.categories.find((c) => c.value === id)?.glCode; return code ? glAccounts.find((g) => g.code === code)?.id ?? "" : ""; };
    const next = gl(categoryId);
    return { ...l, categoryId, glAccountId: next && (!l.glAccountId || l.glAccountId === gl(l.categoryId)) ? next : l.glAccountId };
  }));

  const totals = useMemo(() => {
    let net = 0, tax = 0, weight = 0;
    for (const l of lines) {
      const lt = Math.round((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * 100) / 100;
      net += lt; tax += Math.round(lt * taxRate(l.taxCodeId)) / 100; weight += (Number(l.quantity) || 0) * (Number(l.unitWeightKg) || 0);
    }
    return { net, tax, gross: net + tax, weight };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, company]);

  function pickSupplier(id: string) {
    const s = p.suppliers.find((x) => x.id === id);
    setH((x) => ({
      ...x, supplierId: id,
      ...(s && {
        currencyCode: s.currencyCode || x.currencyCode,
        paymentTermId: s.paymentTermId || x.paymentTermId,
        incoterm: s.incoterm || x.incoterm,
        incotermPlace: s.incotermPlace || x.incotermPlace,
        termsTemplateId: s.termsTemplateId || x.termsTemplateId,
      }),
    }));
    if (s?.termsTemplateId) setTermsMode(s.termsTemplateId);
  }
  function pickCompany(id: string) {
    const c = p.companies.find((x) => x.id === id);
    setH((x) => ({
      ...x, companyId: id, currencyCode: c?.currencyCode ?? x.currencyCode, shipTo: c?.defaultShipTo ?? "",
    }));
    setTermsMode(p.termsTemplates.find((t) => t.companyId === id && t.isDefault)?.id ?? "none");
    setLines((ls) => ls.map((l) => ({ ...l, taxCodeId: "", glAccountId: "", costCentreId: "" })));
    setAllCodes({ glAccountId: "", costCentreId: "" });
  }
  const setLine = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const inp = (k: string, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm"><span className="font-medium text-slate-700">{label}</span>
      <input name={k} value={h[k] ?? ""} onChange={(e) => set(k, e.target.value)} className={ic} {...extra} /></label>
  );
  const day = (k: string, label: string, required = false, title?: string) => (
    <label className="block text-sm"><span className="font-medium text-slate-700">{label}</span>
      <DateInput name={k} value={h[k] ?? ""} onValue={(d) => set(k, d)} required={required} title={title} className={ic} /></label>
  );
  const sel = (k: string, label: string, opts: Opt[], empty: string | null = "—", onChange?: (v: string) => void) => (
    <label className="block text-sm"><span className="font-medium text-slate-700">{label}</span>
      <select name={k} value={h[k] ?? ""} onChange={(e) => (onChange ? onChange(e.target.value) : set(k, e.target.value))} className={ic}>
        {empty !== null && <option value="">{empty}</option>}
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select></label>
  );

  return (
    <form action={action} className="space-y-5">
      {h.id && <input type="hidden" name="id" value={h.id} />}
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      {state.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}

      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
        <h2 className="font-semibold text-slate-900 sm:col-span-3">Order</h2>
        {p.companies.length > 1
          ? sel("companyId", "Company", p.companies.map((c) => ({ value: c.id, label: c.name })), null, h.id ? () => {} : pickCompany)
          : <input type="hidden" name="companyId" value={h.companyId} />}
        {sel("supplierId", "Supplier *", p.suppliers.map((s) => ({ value: s.id, label: s.label })), "Choose a supplier…", pickSupplier)}
        {day("orderDate", "Order date *", true)}
        {sel("currencyCode", "Currency", p.currencies, null)}
        {inp("quoteNo", "Supplier quote no.")}
        {day("quoteDate", "Quote date")}
        {day("ackDueDate", "Order confirmation due", false, "Date by which the supplier should confirm this order")}
        <label className="block text-sm"><span className="font-medium text-slate-700">Delivery date (all lines)</span>
          <DateInput value={allDelivery} onValue={(d) => { setAllDelivery(d); setLines((ls) => ls.map((l) => ({ ...l, dueDate: d }))); }} className={ic} />
          <span className="text-xs text-slate-500">Fills every line. You can still change single lines.</span></label>
        {inp("projectNo", "Project / sales order no.")}
        {inp("buyerPhone", "Buyer phone (printed)")}
        {sel("departmentId", "Department", p.departments.filter((d) => d.companyId === company?.id).map((d) => ({ value: d.id, label: d.name })), "—")}
        {codeLists.map((c) => (
          <label key={c.key} className="block text-sm"><span className="font-medium text-slate-700">{c.label} (all lines)</span>
            <select value={allCodes[c.key]} onChange={(e) => { setAllCodes((x) => ({ ...x, [c.key]: e.target.value })); setLines((ls) => ls.map((l) => ({ ...l, [c.key]: e.target.value }))); }} className={ic}>
              <option value="">—</option>{c.list.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
            <span className="text-xs text-slate-500">{c.list.length ? "Fills every line. Not printed for the supplier." : `No ${c.label.toLowerCase()} yet. Ask your admin to add them in Settings.`}</span></label>
        ))}
        {supplierWarning && <p role="status" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 sm:col-span-3">⚠ {supplierWarning}</p>}
      </section>

      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
        <h2 className="font-semibold text-slate-900 sm:col-span-3">Delivery and terms</h2>
        <label className="block text-sm sm:row-span-2"><span className="font-medium text-slate-700">Ship to</span>
          <textarea name="shipTo" value={h.shipTo ?? ""} onChange={(e) => set("shipTo", e.target.value)} rows={4} className={ic} /></label>
        {sel("incoterm", "Incoterms 2020", p.incoterms.map((i) => ({ value: i, label: i })))}
        {inp("incotermPlace", "Incoterms place")}
        {sel("freightBy", "Freight handled by", [{ value: "SUPPLIER", label: "Supplier" }, { value: "BUYER", label: "Buyer" }])}
        {sel("paymentTermId", "Payment terms", p.paymentTerms)}
      </section>

      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label className="block"><span className="font-semibold text-slate-900">Terms & Conditions</span>
            <select value={termsMode} onChange={(e) => setTermsMode(e.target.value)} className={`${ic} min-w-72`}>
              <option value="none">No T&C</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? " (default)" : ""}</option>)}
              <option value="custom">Write T&C for this PO…</option>
            </select></label>
          {p.canEditSettings
            ? <a href="/settings/terms" target="_blank" className="text-blue-700 hover:underline">Add / edit T&C templates ↗</a>
            : !templates.length && <span className="text-xs text-slate-500">No templates yet. Ask your admin to add T&C.</span>}
        </div>
        <input type="hidden" name="termsTemplateId" value={termsMode !== "none" && termsMode !== "custom" ? termsMode : ""} />
        {termsMode === "custom" ? (
          <>
            <textarea name="termsText" value={h.termsText ?? ""} onChange={(e) => set("termsText", e.target.value)} rows={8}
              placeholder="Type or paste the terms for this PO" className={`${ic} font-mono text-xs`} />
            {p.canEditSettings && (
              <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" name="saveTermsAsTemplate" /> Also save as a template named
                <input name="newTemplateName" defaultValue="Purchase terms" className="rounded-md border border-slate-300 px-2 py-1 text-sm" /></label>
            )}
          </>
        ) : termsMode !== "none" ? (
          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-3 font-sans text-xs text-slate-700">{templates.find((t) => t.id === termsMode)?.body}</pre>
        ) : (
          <p className="text-slate-500">This PO will be sent without Terms & Conditions.</p>
        )}
        {termsMode !== "none" && <p className="text-xs text-slate-500">These terms are printed on the last page of the PO.</p>}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Lines</h2>
        <div className="mt-3 space-y-3">
          {lines.map((l, i) => {
            const li = (k: keyof Line, label: string, cls = "", extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
              <label className={`block text-xs text-slate-500 ${cls}`}>{label}
                <input value={l[k]} onChange={(e) => setLine(i, k, e.target.value)} aria-label={`Line ${(i + 1) * 10} ${label}`} className={ic} {...extra} /></label>
            );
            const lineTotal = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0);
            return (
              <div key={i} className="rounded-lg border border-slate-200 p-3" data-line={i}>
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-700">{l.lineNo ? `Line ${l.lineNo}` : "New line"}</span>
                  <span className="flex gap-3">
                    <span className="font-medium text-slate-900">{money(lineTotal, h.currencyCode)}</span>
                    <button type="button" onClick={() => setLines((ls) => [...ls.slice(0, i + 1), { ...l, lineNo: "" }, ...ls.slice(i + 1)])} className="text-xs text-blue-700 hover:underline">Copy</button>
                    {lines.length > 1 && <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="text-xs text-red-600 hover:underline">Remove</button>}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-6">
                  {li("itemNo", "Item no.")}
                  {li("itemRevision", "Rev.")}
                  {li("description", "Description *", "sm:col-span-2")}
                  {li("supplierPartNo", "Supplier part no.")}
                  <label className="block text-xs text-slate-500">Category
                    <select value={l.categoryId} onChange={(e) => pickCategory(i, e.target.value)} className={ic}>
                      <option value="">—</option>{p.categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select></label>
                  {li("quantity", "Quantity *", "", { type: "number", step: "any", min: "0" })}
                  {li("uom", "Unit")}
                  {li("unitPrice", `Unit price (${h.currencyCode})`, "", { type: "number", step: "any", min: "0" })}
                  <label className="block text-xs text-slate-500">Tax
                    <select value={l.taxCodeId} onChange={(e) => setLine(i, "taxCodeId", e.target.value)} className={ic}>
                      <option value="">None</option>{company?.taxCodes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </select></label>
                  <label className="block text-xs text-slate-500">Delivery date
                    <DateInput value={l.dueDate} onValue={(d) => setLine(i, "dueDate", d)} aria-label={`Line ${(i + 1) * 10} Delivery date`} className={ic} /></label>
                  {li("projectNo", "Project / SO no.")}
                  {codeLists.map((c) => (
                    <label key={c.key} className="block text-xs text-slate-500">{c.label}{c.required ? " *" : ""}
                      <select value={l[c.key]} onChange={(e) => setLine(i, c.key, e.target.value)} aria-label={`Line ${(i + 1) * 10} ${c.label}`} className={ic}>
                        <option value="">—</option>{c.list.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                      </select></label>
                  ))}
                  {li("drawingRefs", "Drawing refs", "sm:col-span-2")}
                  {li("material", "Material", "sm:col-span-2")}
                  {li("unitWeightKg", "Unit weight (kg)", "", { type: "number", step: "any", min: "0" })}
                  <div className="self-end pb-2 text-xs text-slate-500">Total weight: {((Number(l.quantity) || 0) * (Number(l.unitWeightKg) || 0)).toLocaleString("en-GB")} kg</div>
                </div>
              </div>
            );
          })}
        </div>
        <button type="button" onClick={() => setLines((ls) => [...ls, { ...emptyLine(), ...allCodes, dueDate: allDelivery || (ls.at(-1)?.dueDate ?? "") }])} className="mt-3 text-sm font-medium text-blue-700 hover:underline">+ Add line</button>
        <dl className="ml-auto mt-4 w-72 space-y-1 text-sm">
          <div className="flex justify-between"><dt className="text-slate-600">Net</dt><dd>{money(totals.net, h.currencyCode)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-600">Tax</dt><dd>{money(totals.tax, h.currencyCode)}</dd></div>
          <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold"><dt>Total</dt><dd>{money(totals.gross, h.currencyCode)}</dd></div>
          {totals.weight > 0 && <div className="flex justify-between text-xs text-slate-500"><dt>Total weight</dt><dd>{totals.weight.toLocaleString("en-GB")} kg</dd></div>}
        </dl>
      </section>

      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
        <label className="block text-sm"><span className="font-medium text-slate-700">Notes to supplier (printed)</span>
          <textarea name="notes" value={h.notes ?? ""} onChange={(e) => set("notes", e.target.value)} rows={3} className={ic} /></label>
        <label className="block text-sm"><span className="font-medium text-slate-700">Internal notes (not printed)</span>
          <textarea name="internalNotes" value={h.internalNotes ?? ""} onChange={(e) => set("internalNotes", e.target.value)} rows={3} className={ic} /></label>
      </section>

      <button disabled={pending} className="rounded-md bg-blue-700 px-5 py-2 font-medium text-white hover:bg-blue-800 disabled:opacity-60">
        {pending ? "Saving…" : "Save draft"}
      </button>
    </form>
  );
}
