import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { SubmitButton } from "@/components/submit-button";
import { db } from "@/lib/db";
import { saveCatalogSettings, saveRequestLimit } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function CatalogSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams, pct = Number(user.tenant.catalogChangePct);
  const companies = await db.company.findMany({ where: { tenantId: user.tenantId, id: { in: user.memberships.filter((m) => hasPermission(user, "admin.settings", m.companyId)).map((m) => m.companyId) } }, orderBy: { name: "asc" }, select: { id: true, name: true, currencyCode: true, requestDirectLimit: true } });
  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="Catalog" intro="Buyers upload the price lists of your suppliers. Employees shop in them, their manager approves, and the buyer orders." error={error} saved={saved} />
      <form action={saveCatalogSettings} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">Large price changes</h2>
        <p className="text-slate-600">Changes of this size or more, up or down, are marked and shown first.</p>
        <span className="flex items-center gap-2"><input key={pct} name="pct" type="number" min="0.1" max="100" step="0.1" required defaultValue={pct} aria-label="Large price change in percent" className={`${cell} w-24`} /> %</span>
        <SubmitButton className={saveBtn}>Save</SubmitButton>
      </form>
      {companies.map((c) => (
        <form key={`${c.id}${c.requestDirectLimit}`} action={saveRequestLimit} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <input type="hidden" name="companyId" value={c.id} />
          <h2 className="font-semibold text-slate-900">Small requests without the manager{companies.length > 1 ? `: ${c.name}` : ""}</h2>
          <p className="text-slate-600">Every employee can shop in the catalog, and the own manager approves each request. If you switch this on, requests up to your amount go straight to the buyer. The app checks it when the employee clicks Send.</p>
          <span className="flex flex-wrap items-center gap-2"><label className="flex items-center gap-2"><input type="checkbox" name="on" defaultChecked={Number(c.requestDirectLimit) > 0} className="h-4 w-4" /> No manager approval up to</label><input name="limit" type="number" min="0" step="0.01" defaultValue={Number(c.requestDirectLimit) || ""} placeholder="50" aria-label={`Limit for small requests of ${c.name}`} className={`${cell} w-28`} /> {c.currencyCode} without tax</span>
          <p className="text-xs text-slate-500">The own manager of each person is set in Settings → Users. Without one, the company admin approves.</p>
          <SubmitButton className={saveBtn}>Save</SubmitButton>
        </form>
      ))}
    </div>
  );
}
