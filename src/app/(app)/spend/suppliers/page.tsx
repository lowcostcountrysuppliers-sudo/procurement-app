import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { ALL_COUNTRIES } from "@/lib/suppliers";
import { applyFilter, canManageSpend, canViewSpend, countFor80, filterQuery, loadSpend, supplierTotals, total, type SpendFilter } from "@/lib/spend";
import { Filters, MissingRates, NoSpend, SpendHeader, card, money, percent, unsortedCount } from "../ui";

const COUNTRY = new Map(ALL_COUNTRIES.map((c) => [c.code, c.name]));

// All suppliers by spend, or only the largest ones that together make 80% of it (show=top).
export default async function SpendSuppliersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const f: SpendFilter = await searchParams, manage = canManageSpend(user), top = f.show === "top";
  const s = await loadSpend(user, f.in), r = applyFilter(s, f), c = s.currency, sum = total(r.lines);
  const year = r.all ? "all" : String(r.year), query = filterQuery(f, { year });
  const facts = new Map<string, { count: number; covered: number }>();
  for (const l of r.lines) { const x = facts.get(l.supplierId) ?? { count: 0, covered: 0 }; x.count++; if (l.underContract) x.covered += l.value; facts.set(l.supplierId, x); }
  const ranked = [...supplierTotals(r.lines)].sort((x, y) => y[1] - x[1]), at = countFor80(ranked.map(([, v]) => v)), positive = ranked.reduce((x, [, v]) => x + Math.max(0, v), 0), max = Math.max(1, ranked[0]?.[1] ?? 0);
  const running: number[] = [];
  for (const [, v] of ranked) running.push((running.at(-1) ?? 0) + Math.max(0, v));
  const rows = top ? ranked.slice(0, at) : ranked, tab = (on: boolean) => `rounded-full px-4 py-1.5 text-sm font-semibold ${on ? "bg-slate-800 text-white" : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"}`;
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader active="overview" s={s} path="/spend/suppliers" keep={top ? { show: "top" } : {}} manage={manage} filter={f} toSort={unsortedCount(s)} intro="Your suppliers by spend. Click a supplier to see its purchases." />
      <Link href={`/spend${filterQuery({ year, in: f.in })}`} className="block w-fit text-sm text-blue-700 hover:underline">← Overview</Link>
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={f} path="/spend/suppliers" keep={top ? { show: "top" } : {}} />
          {ranked.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Link href={`/spend/suppliers${query}&show=top`} aria-current={top ? "true" : undefined} className={tab(top)}>{at} make 80% of the spend</Link>
              <Link href={`/spend/suppliers${query}`} aria-current={top ? undefined : "true"} className={tab(!top)}>All {ranked.length.toLocaleString("en-GB")}</Link>
            </div>
          )}
          <section className={card}>
            <h2 className="font-semibold text-slate-900">{top ? "Suppliers that make 80% of your spend" : "Suppliers"} <span className="font-normal text-slate-500">({rows.length.toLocaleString("en-GB")})</span></h2>
            <div className="overflow-x-auto"><table className="mt-2 w-full text-left text-sm">
              <thead className="text-xs text-slate-500"><tr>
                <th className="py-2 pr-3 font-medium">No.</th><th className="px-3 py-2 font-medium">Supplier</th><th className="hidden px-3 py-2 font-medium md:table-cell">Country</th><th className="hidden px-3 py-2 text-right font-medium lg:table-cell">Purchases</th><th className="hidden px-3 py-2 xl:table-cell" /><th className="px-3 py-2 text-right font-medium">Spend</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Share</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell" title="The share of this supplier and all larger ones together">Added up</th>{s.hasContracts && <th className="hidden py-2 pl-3 font-medium md:table-cell">Contract</th>}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(([id, value], i) => {
                  const sup = s.supplier.get(id), x = facts.get(id)!, covered = x.covered > value / 2;
                  return (
                    <tr key={id} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 tabular-nums text-slate-500">{i + 1}</td>
                      <td className="px-3 py-2"><Link href={`/spend/lines${filterQuery(f, { year, supplier: id, band: undefined })}`} className="font-semibold text-blue-700 hover:underline">{sup?.name ?? "?"}</Link></td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-slate-700 md:table-cell">{sup?.countryCode ? COUNTRY.get(sup.countryCode) ?? sup.countryCode : "–"}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums text-slate-700 lg:table-cell">{x.count.toLocaleString("en-GB")}</td>
                      <td className="hidden w-32 px-3 py-2 xl:table-cell"><span className="block h-3 rounded-r bg-[#257de0]" style={{ width: `${Math.max(1, (Math.max(0, value) / max) * 100)}%` }} /></td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{money(value, c)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums text-slate-700 sm:table-cell">{percent(value, sum)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums text-slate-500 sm:table-cell">{percent(running[i], positive)}</td>
                      {s.hasContracts && <td className="hidden whitespace-nowrap py-2 pl-3 md:table-cell"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${covered ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>{covered ? "✓ Contract" : "No contract"}</span></td>}
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">No purchases match these filters.</td></tr>}
              </tbody>
            </table></div>
          </section>
        </>
      )}
    </div>
  );
}
