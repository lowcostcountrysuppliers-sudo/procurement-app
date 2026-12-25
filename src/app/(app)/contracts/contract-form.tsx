"use client";

import { useActionState } from "react";
import { DateInput } from "@/components/date-input";
import { saveContract, type ContractFormState } from "./actions";

type Opt = { value: string; label: string };
export type ContractFormData = {
  values: Record<string, string>;
  companies: Opt[]; suppliers: Opt[]; types: Opt[]; categories: Opt[]; users: Opt[]; departments: Opt[]; parents: Opt[]; currencies: Opt[];
  templates: { value: string; label: string; typeId: string | null }[];
  clauses?: { value: string; label: string }[];
  paymentTerms: Opt[]; incoterms: string[];
  isNew: boolean;
};

const ic = "mt-1 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600";

export function ContractForm(p: ContractFormData) {
  const [state, action, pending] = useActionState<ContractFormState, FormData>(saveContract, {});
  const v = state.values ?? p.values;
  const text = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <input name={name} defaultValue={v[name] ?? ""} aria-label={label} className={ic} {...props} />
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
  const day = (name: string, label: string, hint?: string) => (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <DateInput name={name} defaultValue={v[name] ?? ""} aria-label={label} className={ic} />
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
  const select = (name: string, label: string, opts: Opt[], empty?: string, hint?: string) => (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <select name={name} defaultValue={v[name] ?? ""} aria-label={label} className={ic}>
        {empty !== undefined && <option value="">{empty}</option>}
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
  const check = (name: string, label: string, hint: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={v[name] === "true"} className="mt-1" />
      <span><span className="font-medium text-slate-700">{label}</span><span className="block text-xs text-slate-500">{hint}</span></span>
    </label>
  );

  return (
    <form action={action} className="space-y-5" key={JSON.stringify(state.values ?? {})}>
      {v.id && <input type="hidden" name="id" value={v.id} />}
      {state.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {p.isNew && (
        <section className="space-y-2 rounded-xl border border-blue-200 bg-blue-50/50 p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Ready contract? Upload it</h2>
          <p className="text-slate-600">If the contract is already written (PDF or Word), upload it here and fill in the details below. No clauses or template are needed.</p>
          <input type="file" name="file" accept=".docx,.pdf,.txt" aria-label="Contract file" className="text-sm file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5" />
          <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" name="final" /> This is the final contract: send it straight for approval (then signature)</label>
        </section>
      )}
      <p className="text-xs text-slate-500">* required to save · ✱ required before approval</p>
      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
        <h2 className="font-semibold text-slate-900 sm:col-span-2">Contract</h2>
        <div className="sm:col-span-2">{text("name", "Contract name *", { required: true, placeholder: "e.g. Label supply 2027" })}</div>
        {select("typeId", "Contract type ✱", p.types, "Choose type…")}
        {select("supplierId", "Supplier *", p.suppliers, "Choose supplier…")}
        {select("categoryId", "Category", p.categories, "No category")}
        {p.companies.length > 1 ? select("companyId", "Our company *", p.companies) : <input type="hidden" name="companyId" value={v.companyId} />}
        {select("parentId", "Part of (parent contract)", p.parents, "None", "e.g. a division agreement under a master agreement")}
        {text("internalRef", "Internal reference")}
      </section>
      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
        <h2 className="font-semibold text-slate-900 sm:col-span-2">Owners</h2>
        {select("ownerId", "Contract owner *", p.users, undefined, "Usually the buyer who manages the contract")}
        {select("businessOwnerId", "Business owner", p.users, "None", "The person who uses the goods or service, e.g. the IT manager")}
        {select("departmentId", "Department", p.departments, "None")}
      </section>
      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
        <h2 className="font-semibold text-slate-900 sm:col-span-3">Value and dates</h2>
        {select("currencyCode", "Currency *", p.currencies)}
        {text("annualValue", "Annual value ✱", { inputMode: "decimal" }, "Used for the value per year")}
        {text("totalValue", "Total contract value ✱", { inputMode: "decimal" }, "Used for approvals")}
        {day("startDate", "Start date ✱")}
        {day("endDate", "End date ✱", "Leave empty if evergreen")}
        {text("noticeDays", "Notice period (days)", { inputMode: "numeric" }, "Days before the end date to cancel")}
        {check("evergreen", "Evergreen (no end date)", "Runs until someone cancels it")}
        {check("autoRenew", "Renews automatically", "Extends by one year at the end date unless cancelled")}
      </section>
      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
        <h2 className="font-semibold text-slate-900 sm:col-span-3">Commercial terms</h2>
        {select("paymentTermId", "Payment terms", p.paymentTerms, "Not set")}
        {select("incoterm", "Incoterm", p.incoterms.map((x) => ({ value: x, label: x })), "Not set")}
        {text("incotermPlace", "Incoterm place", { placeholder: "e.g. Istanbul" })}
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <label className="block text-sm"><span className="font-medium text-slate-700">Description / notes</span>
          <textarea name="description" defaultValue={v.description ?? ""} rows={3} className={ic} /></label>
        {p.isNew && p.templates.length > 0 && (
          <div className="mt-4">{select("templateId", "Create the first draft from a template", p.templates, "No template (upload a file later)", "Its clauses and contract terms are asked for next, step by step")}</div>
        )}
        {p.isNew && (p.clauses?.length ?? 0) > 0 && (
          <details className="mt-4 rounded-md border border-slate-200 p-3 text-sm">
            <summary className="cursor-pointer font-medium text-slate-700">Or pick clauses from the library{p.templates.length ? " (used only when no template is chosen)" : ""}</summary>
            <p className="mt-1 text-xs text-slate-500">The first draft is built from the clauses you tick, in this order. You can add more clauses, or a blank one, after you create the contract.</p>
            <div className="mt-2 grid gap-1 sm:grid-cols-2">
              {p.clauses!.map((c) => <label key={c.value} className="flex items-center gap-2"><input type="checkbox" name="clauseIds" value={c.value} aria-label={`Clause: ${c.label}`} /> {c.label}</label>)}
            </div>
          </details>
        )}
      </section>
      <button disabled={pending} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">
        {pending ? "Saving…" : p.isNew ? "Create contract" : "Save contract"}
      </button>
    </form>
  );
}
