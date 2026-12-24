import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canManageSpend, canViewSpend, type SpendFilter } from "@/lib/spend";
import { STEPS, STEP_LABEL, TYPE_LABEL, allSavingsCompanyIds, canViewSavings, counts, isAgreed, loadSavings, savingSums, type TrackedSaving } from "@/lib/savings";
import { FilterForm } from "../filter-form";
import { MissingRates, Notice, SpendHeader, card, money, percent, price, primary, secondary, short, unsortedCount } from "../ui";
import { StepPill, TargetBar } from "./ui";

const prices = (x: TrackedSaving) => (x.oldPrice !== null && x.newPrice !== null ? `${x.type === "AVOIDANCE" ? "Asked " : ""}${price(Number(x.oldPrice), x.currencyCode)} → ${price(Number(x.newPrice), x.currencyCode)}` : x.achieved !== null ? "Amount entered by hand" : "–");

export default async function SavingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSavings(user)) return <p className="text-slate-600">You do not have access to savings.</p>;
  const f: SpendFilter = await searchParams, manage = canManageSpend(user), everybody = allSavingsCompanyIds(user).length > 0;
  const { s, savings, target, people, targetYears } = await loadSavings(user, f.in), c = s.currency, thisYear = new Date().getUTCFullYear();
  const years = [...new Set([thisYear, ...targetYears, ...savings.map((x) => x.year), ...(/^20\d\d$/.test(f.year ?? "") ? [Number(f.year)] : [])])].sort((a, b) => b - a), year = years.includes(Number(f.year)) ? Number(f.year) : thisYear;
  const person = everybody && f.person && (people.has(f.person) || f.person === user.id) ? f.person : null;
  const ofYear = savings.filter((x) => x.year === year && (!person || x.ownerId === person)), step = [...STEPS, "DROPPED"].find((x) => x === f.step);
  const rows = ofYear.filter((x) => (step ? x.step === step : x.step !== "DROPPED")), sums = savingSums(ofYear);
  // Without a person, the target is the sum of everybody who has one.
  const single = person ?? (everybody ? null : user.id), owners = single ? [single] : s.buyers.size ? [...s.buyers.keys()] : [];
  const goals = owners.map((id) => target(id, year)).filter((x): x is number => x !== null), goal = goals.length ? goals.reduce((a, b) => a + b, 0) : null, left = goal === null ? null : Math.max(0, goal - sums.agreed);
  const url = (extra: Record<string, string | undefined>) => { const q = new URLSearchParams(Object.entries({ year: String(year), person: person ?? undefined, in: f.in, step, ...extra }).filter((x): x is [string, string] => !!x[1])); return `/spend/savings?${q}`; };
  const warnings = ofYear.flatMap((x) => { const bad = x.uses.filter((u) => u.tooDear); return bad.length ? [{ x, bad }] : []; }), dropped = ofYear.filter((x) => x.step === "DROPPED").length, who = single === user.id ? "My" : person ? `${people.get(person)}:` : "Our";
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader full={canViewSpend(user)} active="savings" s={s} path="/spend/savings" keep={{ year: String(year), ...(person ? { person } : {}), ...(step ? { step } : {}) }} manage={manage} filter={{ in: f.in }} toSort={canViewSpend(user) ? unsortedCount(s) : 0} intro={everybody ? "The savings of your team, from the idea to the result." : "Your savings, from the idea to the result."}>
        <a href={`/spend/savings/export${url({ step: undefined }).slice("/spend/savings".length)}`} className={secondary}>Export Excel</a>
        {manage && <Link href="/spend/savings/new" className={primary}>+ New saving</Link>}
      </SpendHeader>
      <Notice msg={f.msg} error={f.error} />
      <MissingRates s={s} />
      <FilterForm hidden={{ ...(f.in ? { in: f.in } : {}), ...(step ? { step } : {}) }} selects={[{ name: "year", label: "Year", value: String(year), options: years.map((y) => ({ value: String(y), label: String(y) })) }, ...(everybody ? [{ name: "person", label: "Person", value: person ?? "", options: [{ value: "", label: "Everybody" }, ...[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))] }] : [])]} />
      <section className="space-y-5 rounded-3xl bg-[#0c2a52] p-6 text-white">
        <div className="grid grid-cols-2 gap-5 lg:grid-cols-4">
          {[
            [`${who} target ${year}`, goal === null ? "Not set" : short(goal, c), goal === null ? "The company admin sets it under KPIs" : "set by the company admin"],
            ["Agreed", short(sums.agreed, c), goal ? `${percent(sums.agreed, goal)} of the target` : "agreed and done"],
            ["Achieved so far", short(sums.achieved, c), goal ? `${percent(sums.achieved, goal)} of the target` : "calculated from purchases"],
            ["Still to find", left === null ? "–" : short(left, c), left === null ? "needs a target" : left === 0 ? "the target is covered" : `${percent(left, goal!)} of the target`],
          ].map(([label, value, note]) => <div key={label}><p className="text-sm text-blue-200">{label}</p><p className="text-3xl font-bold tracking-tight">{value}</p><p className="text-xs text-blue-200">{note}</p></div>)}
        </div>
        <TargetBar target={goal} agreed={sums.agreed} achieved={sums.achieved} dark className="h-4" />
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-blue-200">
          <span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-[#00b894]" />Achieved</span><span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-[#6aabf1]" />Agreed, not achieved yet</span>
          <span className="sm:ml-auto">Agreed: cost reduction {money(sums.reduction, c)}, cost avoidance {money(sums.avoidance, c)}</span>
        </div>
      </section>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {STEPS.map((x, i) => {
          const mine = ofYear.filter((y) => y.step === x), on = step === x;
          return (
            <Link key={x} href={url({ step: on ? undefined : x })} aria-current={on ? "true" : undefined} className={`rounded-2xl border bg-white p-4 hover:border-blue-400 ${on ? "border-blue-600 ring-1 ring-blue-600" : "border-slate-200"}`}>
              <span className="text-sm font-semibold text-slate-700">{i + 1}. {STEP_LABEL[x]}</span><span className="mt-1 block text-2xl font-bold tracking-tight text-slate-900">{mine.length}</span>
              <span className="text-sm text-slate-600">{short(mine.filter(counts).reduce((a, y) => a + y.expectedShown, 0), c)} expected</span>
            </Link>
          );
        })}
      </div>
      {warnings.slice(0, 5).map(({ x, bad }) => (
        <p key={x.id} role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"><b>Check:</b> {bad[0].line.poNo ?? bad[0].line.invoiceNo ?? "a purchase"} pays {price(bad[0].paid, x.currencyCode)} instead of {price(Number(x.newPrice), x.currencyCode)}{bad.length > 1 && `, and ${bad.length - 1} more purchase${bad.length === 2 ? " does" : "s do"} the same`}. <Link href={`/spend/savings/${x.id}`} className="font-semibold underline">{x.title}</Link></p>
      ))}
      {warnings.length > 5 && <p className="text-sm text-amber-800">{warnings.length - 5} more savings have purchases with a higher price. They are marked in the list.</p>}
      <section className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold text-slate-900">{step ? STEP_LABEL[step as keyof typeof STEP_LABEL] : "All savings"} <span className="font-normal text-slate-500">({rows.length})</span></h2>{(dropped > 0 || step === "DROPPED") && <Link href={url({ step: step === "DROPPED" ? undefined : "DROPPED" })} className="text-sm text-blue-700 hover:underline">{step === "DROPPED" ? "Show all savings" : `Show ${dropped} dropped`}</Link>}</div>
        <div className="overflow-x-auto"><table className="mt-2 w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr><th className="py-2 pr-3 font-medium">Saving</th>{everybody && <th className="hidden px-3 py-2 font-medium md:table-cell">Person</th>}<th className="hidden px-3 py-2 font-medium lg:table-cell">Kind</th><th className="hidden px-3 py-2 font-medium xl:table-cell">Old → new price</th><th className="px-3 py-2 font-medium">Step</th><th className="px-3 py-2 text-right font-medium">Expected</th><th className="hidden py-2 pl-3 text-right font-medium sm:table-cell">Achieved</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((x) => (
              <tr key={x.id} className="hover:bg-slate-50">
                <td className="py-2 pr-3"><Link href={`/spend/savings/${x.id}`} className="font-semibold text-blue-700 hover:underline">{x.title}</Link><span className="block text-xs text-slate-500">{[x.supplier?.name, x.category?.name, x.yearlyQty !== null ? `${Number(x.yearlyQty).toLocaleString("en-GB", { maximumFractionDigits: 0 })} a year` : null].filter(Boolean).join(" · ")}{x.uses.some((u) => u.tooDear) && <span className="font-semibold text-amber-700"> ⚠ Check the price</span>}</span></td>
                {everybody && <td className="hidden px-3 py-2 text-slate-700 md:table-cell">{x.owner.name}</td>}
                <td className="hidden whitespace-nowrap px-3 py-2 text-slate-700 lg:table-cell">{TYPE_LABEL[x.type]}</td>
                <td className="hidden whitespace-nowrap px-3 py-2 tabular-nums text-slate-700 xl:table-cell">{prices(x)}</td>
                <td className="px-3 py-2"><StepPill step={x.step} /></td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{money(x.expectedShown, c)}</td>
                <td className="hidden whitespace-nowrap py-2 pl-3 text-right tabular-nums sm:table-cell">{isAgreed(x) ? money(x.achievedShown ?? 0, c) : "–"}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="py-10 text-center text-slate-500">{manage ? <>No savings here yet. Start one from <Link href="/spend/opportunities" className="text-blue-700 underline">Opportunities</Link>, or add your own.</> : "No savings here yet."}</td></tr>}
          </tbody>
        </table></div>
      </section>
      <p className="text-xs text-slate-500">A saving counts in the year in which it starts, with its amount for 12 months. Ideas and savings in progress do not count as agreed. Better cash is shown, but it does not count for the target. Achieved is calculated from purchases of the item since the start: old price minus the price paid, times the quantity.</p>
    </div>
  );
}
