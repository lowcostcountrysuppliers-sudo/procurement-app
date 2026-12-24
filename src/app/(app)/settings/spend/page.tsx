import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_COUNTRIES, REGIONS, regionOf } from "@/lib/suppliers";
import { cleanBands } from "@/lib/spend";
import { SubmitButton } from "@/components/submit-button";
import { saveSpendSettings } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function SpendSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const company = await db.company.findFirst({ where: { tenantId: user.tenantId }, orderBy: { createdAt: "asc" }, select: { currencyCode: true } });
  const bands = cleanBands(user.tenant.spendBands), low = new Set(user.tenant.lowCostCountries);
  return (
    <div className="max-w-4xl space-y-5">
      <SettingsHeader title="Spend analysis" intro="These choices change only how the Analysis page groups your suppliers." error={error} saved={saved} />
      <form action={saveSpendSettings} className="space-y-5">
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Supplier size groups</h2>
          <p className="text-slate-600">The limits between small and large suppliers, spend per year in {company?.currencyCode ?? "your main currency"}. The first limit also decides what counts as a small order.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[0, 1, 2, 3].map((i) => <input key={i} name="band" type="number" min="1" step="1" defaultValue={bands[i] ?? ""} aria-label={`Limit ${i + 1}`} placeholder="Not used" className={`${cell} w-36`} />)}
          </div>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Low cost countries</h2>
          <p className="text-slate-600">Tick the countries that count as low cost for your company.</p>
          {REGIONS.map((region) => {
            const list = ALL_COUNTRIES.filter((c) => regionOf(c.code) === region), n = list.filter((c) => low.has(c.code)).length;
            return (
              <details key={region} open={n > 0 && region !== "Other"} className="mt-3 border-t border-slate-100 pt-3">
                <summary className="cursor-pointer font-medium text-slate-800">{region} <span className="font-normal text-slate-500">({n} of {list.length})</span></summary>
                <div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-4">
                  {list.map((c) => <label key={c.code} className="flex items-center gap-2 text-slate-700"><input type="checkbox" name="country" value={c.code} defaultChecked={low.has(c.code)} /> {c.name}</label>)}
                </div>
              </details>
            );
          })}
        </section>
        <SubmitButton className={saveBtn}>Save settings</SubmitButton>
      </form>
    </div>
  );
}
