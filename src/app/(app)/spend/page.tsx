import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { ALL_COUNTRIES } from "@/lib/suppliers";
import { analyse, applyFilter, canManageSpend, canViewSpend, effectSum, filterQuery, loadSpend, sumBy, total, type SpendLine } from "@/lib/spend";
import { canViewSavings } from "@/lib/savings";
import { Concentration, Messages, Ring, Spark, SupplierMap, Treemap, Trend, type Cell, type Message } from "./charts";
import { Filters, MONTHS, MissingRates, NoSpend, Notice, SpendHeader, card, change, money, percent, primary, secondary, short, unsortedCount } from "./ui";

const COUNTRY = new Map(ALL_COUNTRIES.map((c) => [c.code, c.name]));

export default async function SpendPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user) && canViewSavings(user)) redirect("/spend/kpis");
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const manage = canManageSpend(user), f = await searchParams;
  const s = await loadSpend(user, f.in), r = applyFilter(s, f), a = await analyse(user, s, r, f);
  const c = s.currency, sum = a.sum, before = total(r.before);
  const query = (extra: Record<string, string> = {}) => filterQuery(f, { year: r.all ? "all" : String(r.year), ...extra }), lines = (extra: Record<string, string>) => `/spend/lines${query(extra)}`;
  const kindOf = (l: SpendLine) => (l.categoryId ? s.category.get(l.categoryId)?.kind ?? "OPEN" : "UNSORTED");
  const direct = total(r.lines.filter((l) => kindOf(l) === "DIRECT")), indirect = total(r.lines.filter((l) => kindOf(l) === "INDIRECT")), open = total(r.lines.filter((l) => kindOf(l) === "OPEN")), contract = total(r.lines.filter((l) => l.underContract));

  // One box per category; purchases that are not sorted yet use the category name from the file.
  const byCell = new Map<string, Cell>();
  for (const l of r.lines) {
    const text = l.categoryId ? null : l.categoryText, key = l.categoryId ?? `text:${text?.toLowerCase() ?? ""}`;
    const cell = byCell.get(key) ?? { key, label: l.categoryId ? s.category.get(l.categoryId)?.name ?? "?" : text ?? "Not sorted yet", value: 0, group: kindOf(l), href: l.categoryId ? lines({ category: l.categoryId }) : manage ? `/spend/sort${filterQuery({ in: f.in })}` : lines({ category: "none" }) };
    cell.value += l.value; byCell.set(key, cell);
  }
  const sorted = [...byCell.values()].sort((x, y) => y.value - x.value), cells: Cell[] = [];
  for (const group of new Set(sorted.map((x) => x.group))) {
    const mine = sorted.filter((x) => x.group === group), rest = mine.slice(12);
    cells.push(...mine.slice(0, 12), ...(rest.length ? [{ key: `rest-${group}`, label: `${rest.length} others`, value: rest.reduce((x, y) => x + y.value, 0), group }] : []));
  }

  const now = new Date(), months = r.running ? now.getUTCMonth() + 1 : 12, byMonth = sumBy(r.lines, (l) => l.date.getUTCMonth()), byYear = sumBy(r.lines, (l) => l.date.getUTCFullYear());
  const years = r.all ? r.years.filter((y) => byYear.has(y)).reverse() : [];
  const time = r.all ? years.map((y) => ({ key: String(y), label: String(y), value: byYear.get(y) ?? 0, href: `/spend${filterQuery(f, { year: String(y) })}` }))
    : MONTHS.slice(0, months).map((label, i) => ({ key: label, label, value: byMonth.get(i) ?? 0, href: lines({ month: String(i + 1) }) }));
  const versus = r.all ? null : change(sum, before);

  const countries = [...sumBy(r.lines, (l) => s.supplier.get(l.supplierId)?.countryCode ?? "")].filter(([code]) => code).map(([code, value]) => ({ code, name: COUNTRY.get(code) ?? code, value, low: s.lowCost.has(code), href: lines({ country: code }) })).sort((x, y) => y.value - x.value);
  const top = [...a.totals].sort((x, y) => y[1] - x[1]), rest = top.slice(7), max = Math.max(1, top[0]?.[1] ?? 0), mine = new Map<string, SpendLine[]>(top.slice(0, 7).map(([id]) => [id, []]));
  for (const l of r.lines) mine.get(l.supplierId)?.push(l);

  const extra = effectSum(a.dearer, 1), bare = sum - contract, bareSuppliers = new Set(r.lines.filter((l) => !l.underContract).map((l) => l.supplierId)).size, small = a.bands[0];
  const messages: Message[] = [
    ...(s.hasContracts && bare > 0 && bareSuppliers ? [{ icon: "!", tone: "red" as const, big: short(bare, c), text: `is bought without a contract, from ${bareSuppliers} supplier${bareSuppliers === 1 ? "" : "s"}.`, link: "Show purchases", href: lines({ contract: "0" }) }] : []),
    ...(a.dearer.length ? [{ icon: "↗", tone: "amber" as const, big: `${a.dearer.length.toLocaleString("en-GB")} item${a.dearer.length === 1 ? "" : "s"}`, text: `became more expensive. Extra cost about ${short(extra, c)}.`, link: "Show prices", href: `/spend/items${query()}&show=dearer` }] : []),
    ...(a.cash ? [{ icon: "€", tone: "green" as const, big: short(a.cash.value, c), text: `more cash in your bank if ${s.supplier.get(a.cash.supplierId)?.name ?? "one supplier"} moves to your average payment time.`, link: "Show payment terms", href: `/spend/analysis${query()}#payment` }] : []),
    ...(small.suppliers ? [{ icon: "≡", tone: "blue" as const, big: `${small.suppliers} supplier${small.suppliers === 1 ? "" : "s"}`, text: `with less than ${money(s.bands[0], c)} make${small.suppliers === 1 ? "s" : ""} only ${percent(small.value, sum)} of the spend.`, link: "Show small suppliers", href: `/spend/suppliers${query({ band: "0" })}` }] : []),
  ];
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader active="overview" s={s} path="/spend" manage={manage} filter={f} toSort={unsortedCount(s)} intro={`All purchases without VAT, in ${c}: your sent POs${manage ? " and the files you uploaded" : " and uploaded files"}.`}>
        <a href={`/spend/export${query()}`} className={secondary}>Export Excel</a>
        {manage && <Link href="/spend/upload" className={primary}>Upload purchases</Link>}
      </SpendHeader>
      <Notice msg={f.msg} error={f.error} />
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={f} path="/spend" />
          <section className="flex flex-col gap-6 rounded-3xl bg-[#0c2a52] p-6 text-white lg:flex-row lg:items-center">
            <div className="lg:w-60 lg:shrink-0">
              <p className="text-sm text-blue-200">Total spend, {r.all && years.length > 1 ? `${years[0]} to ${years[years.length - 1]}` : r.label}</p>
              <Link href={lines({})} title={money(sum, c)} className="block whitespace-nowrap text-4xl font-bold tracking-tight hover:underline xl:text-5xl">{short(sum, c)}</Link>
              {versus && <p className="mt-2 w-fit rounded-lg bg-blue-900 px-2.5 py-1 text-xs font-semibold">{versus} {r.beforeLabel}</p>}
              <p className="mt-3 text-sm text-blue-200">{a.supplierCount.toLocaleString("en-GB")} supplier{a.supplierCount === 1 ? "" : "s"} · {r.lines.length.toLocaleString("en-GB")} purchase{r.lines.length === 1 ? "" : "s"}</p>
              {Math.abs(sum) >= 1e6 && <p className="text-xs text-blue-200">exactly {money(sum, c)}</p>}
            </div>
            <div className="min-w-0 flex-1"><Trend points={time} currency={c} /></div>
            <div className="flex justify-center gap-2">
              {s.hasContracts && <Ring share={contract / sum} label="Under contract" note={short(contract, c)} href={lines({ contract: "1" })} color="#6aabf1" />}
              <Ring share={direct / sum} label="Direct spend" note={short(direct, c)} href={lines({ kind: "DIRECT" })} color="#00b894" />
              {!s.hasContracts && <Ring share={indirect / sum} label="Indirect spend" note={short(indirect, c)} href={lines({ kind: "INDIRECT" })} color="#6aabf1" />}
            </div>
          </section>
          {open > 0 && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{money(open, c)} is in categories that are not marked as direct or indirect.{" "}
              {hasPermission(user, "admin.settings") ? <Link href="/settings/categories" className="font-medium underline">Mark them in Settings</Link> : "Ask your company admin to mark them in Settings."}</p>
          )}
          {messages.length > 0 && <section><h2 className="mb-2 font-semibold text-slate-900">What stands out</h2><Messages items={messages} /></section>}
          <div className="grid gap-4 *:min-w-0 lg:grid-cols-[5fr_4fr]">
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Where the money goes</h2>
              <Treemap cells={cells} list={sorted} currency={c} />
              <p className="mt-2 text-xs text-slate-500">A bigger box means more spend. Small boxes have only a number: find it in the list. Click a box or a row to see its purchases.{cells.some((x) => x.group === "UNSORTED") && manage ? " Purple ones open To sort." : ""}</p>
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Where your suppliers are</h2>
              <div className="mt-1 flex gap-4 text-xs text-slate-600"><span><span className="mr-1.5 inline-block size-2.5 rounded-full bg-[#f47230]" />Low cost country</span><span><span className="mr-1.5 inline-block size-2.5 rounded-full bg-[#257de0]" />Other country</span></div>
              {countries.length ? <SupplierMap places={countries} currency={c} /> : <p className="my-8 text-sm text-slate-500">Your suppliers have no country yet. Add it in the Supplier Master.</p>}
              <div className="mt-3 grid grid-cols-2 gap-x-6 text-sm">{countries.slice(0, 18).map((x) => <Link key={x.code} href={x.href} className="flex justify-between gap-2 border-t border-slate-100 py-1.5 hover:bg-slate-50"><span className="truncate text-slate-700">{x.name}</span><span className="font-semibold tabular-nums text-slate-900">{percent(x.value, sum)}</span></Link>)}</div>
              <p className="mt-2 text-xs text-slate-500">{countries.length > 0 && `${percent(a.regions.low.value, sum)} of the spend is in low cost countries. ${countries.length} countr${countries.length === 1 ? "y" : "ies"} in total.`}{a.regions.unknown > 0 && ` ${percent(a.regions.unknown, sum)} is with suppliers without a country.`}</p>
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Top suppliers</h2>
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {top.slice(0, 7).map(([id, value]) => {
                  const own = mine.get(id)!, sup = s.supplier.get(id), covered = total(own.filter((l) => l.underContract)) > value / 2, by = sumBy(own, (l) => (r.all ? l.date.getUTCFullYear() : l.date.getUTCMonth()));
                  return (
                    <li key={id}><Link href={lines({ supplier: id })} className="flex items-center gap-3 py-2 hover:bg-slate-50">
                      <span className="w-36 min-w-0 shrink-0 sm:w-44"><span className="block truncate font-semibold text-slate-900" title={sup?.name}>{sup?.name ?? "?"}</span><span className="block text-xs text-slate-500">{sup?.countryCode ? COUNTRY.get(sup.countryCode) ?? sup.countryCode : "No country"}</span></span>
                      <span className="hidden h-3 min-w-0 flex-1 sm:block"><span className="block h-3 rounded-r bg-[#257de0]" style={{ width: `${Math.max(1, (Math.max(0, value) / max) * 100)}%` }} /></span>
                      <span className="ml-auto w-24 shrink-0 text-right font-semibold tabular-nums text-slate-900">{short(value, c)}</span>
                      <span className="hidden w-16 shrink-0 xl:block"><Spark values={r.all ? years.map((y) => by.get(y) ?? 0) : MONTHS.slice(0, months).map((_, i) => by.get(i) ?? 0)} /></span>
                      {s.hasContracts && <span className={`hidden w-24 shrink-0 rounded-full sm:block px-2 py-1 text-center text-xs font-semibold ${covered ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>{covered ? "✓ Contract" : "No contract"}</span>}
                    </Link></li>
                  );
                })}
              </ul>
              {rest.length > 0 && <p className="mt-2 text-xs text-slate-500">{rest.length} other{rest.length === 1 ? "" : "s"}: {short(rest.reduce((x, [, v]) => x + v, 0), c)}. <Link href={`/spend/suppliers${query()}`} className="text-blue-700 hover:underline">Show all suppliers</Link></p>}
            </section>
            <section className={card}><h2 className="font-semibold text-slate-900">How many suppliers really matter?</h2><Concentration values={[...a.totals.values()]} href={`/spend/suppliers${query()}&show=top`} /></section>
          </div>
          {s.hasContracts && <p className="text-xs text-slate-500">Under contract means the supplier had a signed contract on the day of the purchase. NDAs and employment contracts do not count.</p>}
        </>
      )}
    </div>
  );
}
