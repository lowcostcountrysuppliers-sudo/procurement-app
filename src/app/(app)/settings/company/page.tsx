import { CURRENCIES } from "@/lib/reference-data";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { usesSalesTax } from "@/lib/tax";
import { saveCompany } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function CompanySettingsPage({ searchParams }: { searchParams: Promise<{ company?: string; error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const sp = await searchParams;
  const ids = [...new Set(user.memberships.map((m) => m.companyId))];
  const companies = await db.company.findMany({ where: { id: { in: ids } }, orderBy: { name: "asc" } });
  const c = companies.find((x) => x.id === sp.company) ?? companies[0];
  if (!c) return <p>No company found.</p>;

  const field = (name: keyof typeof c, label: string, hint?: string) => (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <input name={name} defaultValue={c[name] == null ? "" : String(c[name])} className={`${cell} mt-1 block w-full`} />
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );

  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="Company details" intro="These details and your logo are printed on every purchase order." error={sp.error} saved={sp.saved} />
      {companies.length > 1 && (
        <form className="flex gap-2">
          <select name="company" defaultValue={c.id} className={cell}>{companies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <button className="rounded-md border border-slate-300 px-3 text-sm">Open</button>
        </form>
      )}
      <form action={saveCompany} className="space-y-5">
        <input type="hidden" name="id" value={c.id} />
        <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
          {field("name", "Company name")}
          {field("legalName", "Legal name (if different)")}
          <label className="block text-sm"><span className="font-medium text-slate-700">Main currency</span>
            <select name="currencyCode" defaultValue={c.currencyCode} className={`${cell} mt-1 block w-full`}>{CURRENCIES.map((x) => <option key={x.code} value={x.code}>{x.code} – {x.name}</option>)}</select>
            <span className="mt-1 block text-xs text-slate-500">Used for reports, the PO no-approval limit and approval rule amounts. Each PO or contract can still use its own currency.</span></label>
          {field("vatNumber", usesSalesTax(c.countryCode) ? "Tax ID (EIN)" : "VAT / tax number")}
          {field("companyRegNo", "Company registration no.")}
          {field("addressLine1", "Address line 1")}
          {field("addressLine2", "Address line 2")}
          {field("city", "City")}
          {field("postalCode", "Postal code")}
          {field("phone", "Phone")}
          {field("email", "Email")}
          {field("website", "Website")}
        </section>
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">Logo</h2>
          {c.logo && c.logoMime && (
            <div className="flex items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- stored logo, shown as data URL */}
              <img src={`data:${c.logoMime};base64,${Buffer.from(c.logo).toString("base64")}`} alt="Company logo" className="h-14 max-w-48 object-contain" />
              <label className="flex items-center gap-1 text-sm text-slate-600"><input type="checkbox" name="removeLogo" /> Remove logo</label>
            </div>
          )}
          <input type="file" name="logo" accept="image/*" className="block text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-50" />
          <p className="text-xs text-slate-500">PNG, JPG, WebP, GIF or SVG, under 1 MB. Choose the file, then click <b>Save company details</b> at the bottom. A wide logo on a white background prints best.</p>
        </section>
        <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
          <h2 className="font-semibold text-slate-900 sm:col-span-2">Purchase orders</h2>
          {field("poPrefix", "PO number prefix", `Next number: ${c.poPrefix}-${String(c.nextPoNumber).padStart(6, "0")}`)}
          {field("poApprovalLimit", `No-approval limit (${c.currencyCode})`, "POs up to this net amount can be sent without approval. Above it, approval is needed.")}
          {field("deliveryReminderDays", "Delivery reminder (days before)", "The buyer and the supplier get an email this many days before each delivery date, and again if it is overdue. 0 = no reminders.")}
          <label className="block text-sm sm:col-span-2">
            <span className="font-medium text-slate-700">Default delivery address (ship-to)</span>
            <textarea name="defaultShipTo" defaultValue={c.defaultShipTo ?? ""} rows={3} className={`${cell} mt-1 block w-full`} />
          </label>
        </section>
        <button className={saveBtn}>Save company details</button>
      </form>
    </div>
  );
}
