import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canManageSpend, canViewSpend, filterQuery, loadSpend, spendCompanyIds, type SpendFilter } from "@/lib/spend";
import { KINDS, findOpportunities, startedProjects, type Kind } from "@/lib/opportunities";
import { canEditSaving } from "@/lib/savings";
import { Messages } from "../charts";
import { Filters, MissingRates, NoSpend, Notice, SpendHeader, card, money, price, short, unsortedCount } from "../ui";

const LIMIT = 100;

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const f: SpendFilter = await searchParams, manage = canManageSpend(user), s = await loadSpend(user, f.in), c = s.currency;
  const [{ r, list }, started] = [findOpportunities(user, s, f, { money: (v) => money(v, c), price }), await startedProjects(user.tenantId, spendCompanyIds(user))];
  const show = f.show && f.show in KINDS ? (f.show as Kind) : null, rows = show ? list.filter((o) => o.kind === show) : list;
  const saving = list.filter((o) => o.kind !== "terms"), sum = saving.reduce((a, o) => a + o.value, 0), busy = list.filter((o) => started.has(o.key)).length;
  const query = filterQuery(f, { year: String(r.year) }), old = new Date().getUTCFullYear() - r.year;
  const cards = (Object.keys(KINDS) as Kind[]).flatMap((k) => {
    const mine = list.filter((o) => o.kind === k), v = mine.reduce((a, o) => a + o.value, 0);
    return mine.length ? [{ icon: KINDS[k].icon, tone: KINDS[k].tone, big: short(v, c), text: `${KINDS[k].name}: ${mine.length.toLocaleString("en-GB")}. ${KINDS[k].text}.`, href: `/spend/opportunities${query}${show === k ? "" : `&show=${k}`}`, on: show === k, link: show === k ? "Show all" : "Show them" }] : [];
  });
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader active="opportunities" s={s} path="/spend/opportunities" keep={show ? { show } : {}} manage={manage} filter={f} toSort={unsortedCount(s)} intro="Where you could save money. The app finds these in your own purchases." />
      <Notice msg={f.msg} error={f.error} />
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={{ ...f, year: String(r.year) }} path="/spend/opportunities" keep={show ? { show } : {}} oneYear />
          <section className="flex flex-wrap items-center gap-x-14 gap-y-5 rounded-3xl bg-[#0c2a52] p-6 text-white">
            <div>
              <p className="text-sm text-blue-200">Possible savings per year</p>
              <p className="text-4xl font-bold tracking-tight xl:text-5xl" title={money(sum, c)}>up to {short(sum, c)}</p>
              <p className="mt-2 text-sm text-blue-200">An estimate from your purchases in {r.year}{r.running ? " so far" : ""}</p>
            </div>
            <div><p className="text-3xl font-bold">{list.length.toLocaleString("en-GB")}</p><p className="text-sm text-blue-200">opportunit{list.length === 1 ? "y" : "ies"}</p></div>
            <Link href="/spend/savings" className="hover:underline"><p className="text-3xl font-bold">{busy}</p><p className="text-sm text-blue-200">already in a project</p></Link>
          </section>
          {old > 1 && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">These purchases are from {r.year}. Check that the prices and suppliers are still the same before you start.</p>}
          {cards.length > 0 && <Messages items={cards} />}
          <section className={card}>
            <h2 className="font-semibold text-slate-900">{show ? KINDS[show].name : "All opportunities"} <span className="font-normal text-slate-500">({rows.length.toLocaleString("en-GB")})</span></h2>
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {rows.slice(0, LIMIT).map((o) => {
                const p = started.get(o.key);
                return (
                  <li key={o.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 md:flex-nowrap">
                    <span aria-hidden title={KINDS[o.kind].name} className="hidden size-8 shrink-0 place-items-center rounded-lg bg-slate-100 font-bold text-slate-600 sm:grid">{KINDS[o.kind].icon}</span>
                    <span className="w-full min-w-0 sm:w-auto sm:flex-1"><Link href={o.href} className="font-semibold text-slate-900 hover:text-blue-700 hover:underline">{o.title}</Link><span className="line-clamp-2 text-xs text-slate-500" title={o.detail}>{o.detail}</span></span>
                    <span className="w-full text-slate-700 md:w-64 md:shrink-0">{o.how}</span>
                    <span className="w-28 shrink-0 font-semibold tabular-nums text-slate-900 md:text-right">{short(o.value, c)}{o.kind === "terms" && <span className="block text-xs font-normal text-slate-500">cash only</span>}</span>
                    <span className="ml-auto shrink-0 text-right md:w-32">
                      {p ? canEditSaving(user, p) || !manage ? <Link href={`/spend/savings/${p.id}`} title={`Project of ${p.owner}`} className="rounded-full bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-800 hover:underline">In a project</Link> : <span title={`Project of ${p.owner}`} className="rounded-full bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-800">In a project</span>
                        : manage && <Link href={`/spend/savings/new${query}&from=${encodeURIComponent(o.key)}`} className="whitespace-nowrap rounded-lg border border-blue-700 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-50">Start project</Link>}
                    </span>
                  </li>
                );
              })}
              {!rows.length && <li className="py-10 text-center text-slate-500">No opportunities for these filters. Try another year, or upload purchases with item numbers and quantities.</li>}
            </ul>
          </section>
          {rows.length > LIMIT && <p className="text-sm text-slate-500">The {LIMIT} largest of {rows.length.toLocaleString("en-GB")} are shown. Use the cards or the filters to see others.</p>}
          <p className="text-xs text-slate-500">These are estimates, not promises. Some opportunities overlap: a new contract can also lower a price in this list. Your company admin can change the percentages in Settings → Spend analysis. Early payment is about cash and is not part of the total.</p>
        </>
      )}
    </div>
  );
}
