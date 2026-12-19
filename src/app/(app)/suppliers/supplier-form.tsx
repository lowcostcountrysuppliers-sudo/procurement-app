"use client";

import { useActionState, useState } from "react";
import { saveSupplier, type SupplierFormState } from "./actions";

type Option = { value: string; label: string };
type Contact = { name: string; role: string; email: string; phone: string; isPrimary: boolean };

export type SupplierFormProps = {
  supplier?: Record<string, string> & { id?: string };
  contacts?: Contact[];
  countries: Option[];
  currencies: Option[];
  paymentTerms: Option[];
  categories: Option[];
  termsTemplates: Option[];
  incoterms: string[];
  statuses: string[];
  readOnly?: boolean;
};

const inputClass =
  "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50";

export function SupplierForm(props: SupplierFormProps) {
  const [state, action, pending] = useActionState<SupplierFormState, FormData>(saveSupplier, {});
  const v = { ...props.supplier, ...state.values };
  const [contacts, setContacts] = useState<Contact[]>(
    props.contacts?.length ? props.contacts : [{ name: "", role: "", email: "", phone: "", isPrimary: true }],
  );
  const [primary, setPrimary] = useState(Math.max(0, contacts.findIndex((c) => c.isPrimary)));
  const ro = props.readOnly;

  const text = (name: string, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <input name={name} defaultValue={v[name] ?? ""} disabled={ro} className={inputClass} {...extra} />
    </label>
  );
  const select = (name: string, label: string, options: Option[], empty = "—") => (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <select name={name} defaultValue={v[name] ?? ""} disabled={ro} className={inputClass}>
        {empty && <option value="">{empty}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );

  return (
    <form action={action} className="space-y-5">
      {props.supplier?.id && <input type="hidden" name="id" value={props.supplier.id} />}
      {state.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}

      <Section title="General">
        {text("name", "Legal name *", { required: true })}
        {text("tradingName", "Trading name")}
        {select("status", "Status", props.statuses.map((s) => ({ value: s, label: s[0] + s.slice(1).toLowerCase() })), "")}
        {text("erpNumber", "ERP supplier number", { placeholder: "Number in your ERP / accounting system" })}
        {select("categoryId", "Category", props.categories, props.categories.length ? "—" : "No categories yet (Settings → Categories)")}
        {text("vatNumber", "VAT / tax number")}
        {text("companyRegNo", "Company registration no.")}
      </Section>

      <Section title="Address and contact">
        {text("addressLine1", "Address line 1")}
        {text("addressLine2", "Address line 2")}
        {text("city", "City")}
        {text("postalCode", "Postal code")}
        {select("countryCode", "Country", props.countries)}
        {text("website", "Website")}
        {text("email", "Email (for purchase orders)", { type: "email" })}
        {text("phone", "Phone")}
      </Section>

      <Section title="Purchasing defaults" hint="These fill in automatically on new purchase orders for this supplier.">
        {select("currencyCode", "Currency", props.currencies)}
        {select("paymentTermId", "Payment terms", props.paymentTerms)}
        {select("incoterm", "Incoterms 2020", props.incoterms.map((i) => ({ value: i, label: i })))}
        {text("incotermPlace", "Incoterms place", { placeholder: "e.g. Hamburg port" })}
        {select("termsTemplateId", "Terms & Conditions", props.termsTemplates, "Company default")}
      </Section>

      <Section title="Bank details">
        {text("bankName", "Bank name")}
        {text("iban", "IBAN")}
        {text("swiftBic", "SWIFT / BIC")}
        {text("bankAccountNo", "Account number (if no IBAN)")}
      </Section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Contacts</h2>
        <input type="hidden" name="contact_primary" value={primary} />
        <div className="mt-3 space-y-2">
          {contacts.map((c, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto_auto]">
              {(["name", "role", "email", "phone"] as const).map((f) => (
                <label key={f} className="block">
                  <span className="text-xs text-slate-500">{f === "name" ? "Name" : f === "role" ? "Role" : f === "email" ? "Email" : "Phone"}</span>
                  <input
                    name={`contact_${f}`}
                    value={c[f]}
                    disabled={ro}
                    onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, [f]: e.target.value } : x)))}
                    className={inputClass}
                  />
                </label>
              ))}
              <label className="flex items-center gap-1 pb-2 text-xs text-slate-600">
                <input type="radio" checked={primary === i} disabled={ro} onChange={() => setPrimary(i)} /> Primary
              </label>
              {!ro && (
                <button type="button" onClick={() => { setContacts(contacts.filter((_, j) => j !== i)); setPrimary(0); }} className="pb-2 text-xs text-red-600 hover:underline">
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        {!ro && (
          <button type="button" onClick={() => setContacts([...contacts, { name: "", role: "", email: "", phone: "", isPrimary: false }])} className="mt-3 text-sm font-medium text-blue-700 hover:underline">
            + Add contact
          </button>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <label className="block">
          <span className="font-semibold text-slate-900">Notes</span>
          <textarea name="notes" defaultValue={v.notes ?? ""} disabled={ro} rows={3} className={inputClass} />
        </label>
      </section>

      {!ro && (
        <button disabled={pending} className="rounded-md bg-blue-700 px-5 py-2 font-medium text-white hover:bg-blue-800 disabled:opacity-60">
          {pending ? "Saving…" : "Save supplier"}
        </button>
      )}
    </form>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {hint && <p className="text-sm text-slate-500">{hint}</p>}
      <div className="mt-3 grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}
