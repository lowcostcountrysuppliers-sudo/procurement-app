import Link from "next/link";
import { hasPermission, requireUser } from "@/lib/auth";
import { canManageSpend, canViewSpend, filterQuery, type SpendFilter } from "@/lib/spend";
import { canViewSavings, loadKpis } from "@/lib/savings";
import { SubmitButton } from "@/components/submit-button";
import { FilterForm } from "../filter-form";
import { Ring } from "../charts";
import { MissingRates, Notice, SpendHeader, card, money, percent, primary, secondary, short, unsortedCount } from "../ui";
import { TargetBar } from "../savings/ui";
import { saveTargets } from "../savings/actions";

const share = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);

export default async function KpisPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSavings(user)) return <p className="text-slate-600">You do not have access to KPIs.</p>;
  const f: SpendFilter = await searchParams, k = await loadKpis(user, f.year, f.in), { s, team, rows, year, everybody } = k, c = s.currency, full = canViewSpend(user), manage = canManageSpend(user);
  const admin = manage && hasPermission(user, "admin.settings"), query = filterQuery({ year: String(year), in: f.in });
  const savingsHref = (person?: string) => `/spend/savings${query}${person ? `&person=${person}` : ""}`;
  const linesHref = (extra: SpendFilter) => (full ? `/spend/lines${filterQuery({ year: String(year), in: f.in, ...(everybody ? {} : { buyer: user.id }), ...extra })}` : `/spend/kpis${query}`);
  const tiles = [
    ...(s.hasContracts ? [{ label: "Spend under contract", value: share(team.contract), note: team.spend > 0 ? `${short(team.covered, c)} of ${short(team.spend, c)}` : "no purchases in this year" }] : []),
    ...(k.hasPOs ? [{ label: "On-time delivery", value: share(team.onTime), note: team.delivered ? `of ${team.delivered.toLocaleString("en-GB")} delivered PO line${team.delivered === 1 ? "" : "s"}` : "enter “Delivered on” on your POs" }] : []),
    ...(k.hasScores ? [{ label: "Average supplier score", value: team.score === null ? "–" : `${team.score.toFixed(1)} / 10`, note: "from Vendor evaluation" }] : []),
  ];
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader full={full} active="kpis" s={s} path="/spend/kpis" manage={manage} filter={{ in: f.in, year: String(year) }} toSort={full ? unsortedCount(s) : 0} intro={everybody ? "How your procurement team is doing." : "Your results. Your managers, finance and the company admin see them too."}>
        <a href={`/spend/kpis/export/pdf${query}`} className={secondary}>PDF</a><a href={`/spend/kpis/export/xlsx${query}`} className={secondary}>Export Excel</a>
      </SpendHeader>
      <Notice msg={f.msg} error={f.error} />
      <MissingRates s={s} />
      <FilterForm hidden={f.in ? { in: f.in } : {}} selects={[{ name: "year", label: "Year", value: String(year), options: k.years.map((y) => ({ value: String(y), label: String(y) })) }]} />
      <section className="flex flex-col gap-6 rounded-3xl bg-[#0c2a52] p-6 text-white lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1 space-y-3">
          <div><p className="text-sm text-blue-200">Savings achieved in {year}</p><Link href={savingsHref()} className="text-4xl font-bold tracking-tight hover:underline xl:text-5xl">{short(team.achieved, c)}</Link></div>
          <TargetBar target={team.target} agreed={team.agreed} achieved={team.achieved} dark className="h-4" />
          <p className="text-sm text-blue-200">{team.target ? `Target ${money(team.target, c)}. Agreed ${money(team.agreed, c)}, which is ${percent(team.agreed, team.target)}.` : `Agreed ${money(team.agreed, c)}. No target for ${year} yet.`}</p>
        </div>
        <div className="flex justify-center gap-2">
          {team.target ? <Ring share={team.achieved / team.target} label="Of the target" note={`target ${short(team.target, c)}`} href={savingsHref()} color="#00b894" /> : null}
          {team.contract !== null && <Ring share={team.contract} label="Under contract" note={short(team.covered, c)} href={linesHref({ contract: "1" })} color="#6aabf1" />}
        </div>
      </section>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{tiles.map((t) => <div key={t.label} className={card}><p className="text-sm text-slate-600">{t.label}</p><p className="mt-1 text-3xl font-bold tracking-tight text-slate-900">{t.value}</p><p className="text-xs text-slate-500">{t.note}</p></div>)}</div>
      <section className={card}>
        <h2 className="font-semibold text-slate-900">{everybody ? "Per person" : "My line"}</h2>
        <div className="overflow-x-auto"><table className="mt-2 w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr><th className="py-2 pr-3 font-medium">Person</th><th className="px-3 py-2 text-right font-medium">Target</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Agreed</th><th className="px-3 py-2 text-right font-medium">Achieved</th><th className="hidden px-3 py-2 font-medium lg:table-cell">Progress</th>{s.hasContracts && <th className="hidden px-3 py-2 text-right font-medium md:table-cell">Under contract</th>}{k.hasPOs && <th className="hidden px-3 py-2 text-right font-medium md:table-cell">On time</th>}{k.hasScores && <th className="hidden py-2 pl-3 text-right font-medium md:table-cell">Supplier score</th>}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((x) => (
              <tr key={x.id} className="hover:bg-slate-50">
                <td className="py-2.5 pr-3"><Link href={savingsHref(everybody ? x.id : undefined)} className="font-semibold text-blue-700 hover:underline">{x.name}</Link><span className="block text-xs text-slate-500">{x.role || "No longer active"}</span></td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{x.target === null ? <span className="text-slate-500">No target</span> : money(x.target, c)}</td>
                <td className="hidden whitespace-nowrap px-3 py-2 text-right tabular-nums sm:table-cell">{money(x.agreed, c)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{money(x.achieved, c)}</td>
                <td className="hidden w-48 px-3 py-2 lg:table-cell">{(x.target || x.agreed > 0) && <TargetBar target={x.target} agreed={x.agreed} achieved={x.achieved} />}</td>
                {s.hasContracts && <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{full && x.contract !== null ? <Link href={linesHref({ buyer: x.id, contract: "1" })} className="text-blue-700 hover:underline">{share(x.contract)}</Link> : share(x.contract)}</td>}
                {k.hasPOs && <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{share(x.onTime)}</td>}
                {k.hasScores && <td className="hidden py-2 pl-3 text-right tabular-nums md:table-cell">{x.score === null ? "–" : x.score.toFixed(1)}</td>}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="py-10 text-center text-slate-500">There are no buyers yet. Your company admin adds them in Settings → Users.</td></tr>}
          </tbody>
        </table></div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600"><span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-blue-700" />Achieved</span><span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-blue-300" />Agreed, not achieved yet</span></div>
      </section>
      {admin && rows.length > 0 && (
        <details className={`${card} text-sm`} open={team.target === null}>
          <summary className="cursor-pointer font-semibold text-slate-900">Set the savings targets for {year}</summary>
          <p className="mt-2 text-slate-600">One amount per person and year, in {s.ownCurrency}. Leave it empty for people without a savings target, for example operational buyers.</p>
          <form key={`${year}-${rows.map((x) => x.target).join()}`} action={saveTargets} className="mt-3 space-y-2">
            <input type="hidden" name="year" value={year} />
            {rows.map((x) => <label key={x.id} className="flex flex-wrap items-center gap-3"><span className="w-48 truncate text-slate-800">{x.name}</span><input name={`target-${x.id}`} type="number" min="0" step="any" inputMode="decimal" defaultValue={k.stored.get(x.id) ?? ""} placeholder="No target" className="w-40 rounded-lg border border-slate-300 px-3 py-2" /> {s.ownCurrency}</label>)}
            <SubmitButton className={`${primary} mt-2`}>Save targets</SubmitButton>
          </form>
        </details>
      )}
      <p className="text-xs text-slate-500">Savings: agreed and done savings that start in {year}, cost reduction and cost avoidance together. Under contract and supplier score look at the purchases of {year}; for a person, those where they are the buyer. On time compares “Delivered on” with the delivery date on each PO line.</p>
    </div>
  );
}
