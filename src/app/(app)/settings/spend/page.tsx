import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_COUNTRIES, REGIONS, regionOf } from "@/lib/suppliers";
import { CURRENCIES } from "@/lib/reference-data";
import { cleanBands } from "@/lib/spend";
import { spendCurrencyOf } from "@/lib/spend-parse";
import { SubmitButton } from "@/components/submit-button";
import { saveSpendSettings } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function SpendSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const company = await db.company.findFirst({ where: { tenantId: user.tenantId }, orderBy: { createdAt: "asc" }, select: { currencyCode: true } });
  const own = spendCurrencyOf(null, company?.currencyCode ?? "EUR");
  const bands = cleanBands(user.tenant.spendBands), low = new Set(user.tenant.lowCostCountries);
  return (
    <div className="max-w-4xl space-y-5">
      <SettingsHeader title="Spend analysis" intro="These choices change only what Spend analysis shows. Your purchase orders and contracts stay as they are." error={error} saved={saved} />
      <form action={saveSpendSettings} className="space-y-5">
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Currency</h2>
          <p className="text-slate-600">Spend analysis opens in this currency, and everyone can switch it at the top of the page. Each purchase uses the exchange rate of its own day. A stable currency makes it easier to compare years.</p>
          <select key={user.tenant.spendCurrency ?? ""} name="spendCurrency" aria-label="Currency of Spend analysis" defaultValue={user.tenant.spendCurrency ?? ""} className={`${cell} mt-3`}>
            <option value="">Automatic ({own})</option>{CURRENCIES.map((x) => <option key={x.code} value={x.code}>{x.code} – {x.name}</option>)}
          </select>
          <p className="mt-2 text-xs text-slate-500">If you change the currency, check the limits below too.</p>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Supplier size groups</h2>
          <p className="text-slate-600">The limits between small and large suppliers, spend per year in {user.tenant.spendCurrency ?? own}. The first limit also decides what counts as a small order.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[0, 1, 2, 3].map((i) => <input key={i} name="band" type="number" min="1" step="1" defaultValue={bands[i] ?? ""} aria-label={`Limit ${i + 1}`} placeholder="Not used" className={`${cell} w-36`} />)}
          </div>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Estimates for opportunities</h2>
          <p className="text-slate-600">The app uses these percentages to estimate possible savings. Use the results you usually get.</p>
          <div className="mt-3 flex flex-wrap gap-6">
            {([["contractSavingPct", "New contract with a supplier", user.tenant.contractSavingPct], ["bundleSavingPct", "Fewer suppliers in a category", user.tenant.bundleSavingPct]] as const).map(([name, label, value]) => (
              <label key={name} className="text-slate-700">{label}<span className="mt-1 flex items-center gap-2"><input name={name} type="number" min="0" max="50" step="0.1" required defaultValue={Number(value)} className={`${cell} w-24`} /> % of the spend</span></label>
            ))}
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
