import Link from "next/link";
import { canOpenSuppliers, hasPermission, requireUser } from "@/lib/auth";
import { analyse, applyFilter, canManageSpend, canViewSpend, filterQuery, loadSpend, type SpendFilter } from "@/lib/spend";
import { formatDate } from "@/lib/po";
import { Bars, Filters, MissingRates, NoSpend, SpendHeader, bandLabel, card, money, percent, price, secondary, short, unsortedCount } from "../ui";

const th = "whitespace-nowrap py-2 pr-3 font-medium", td = "py-2 pr-3", numTh = `${th} text-right`, num = `${td} whitespace-nowrap text-right tabular-nums`;

export default async function SpendAnalysisPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const manage = canManageSpend(user), f: SpendFilter = await searchParams;
  const s = await loadSpend(user, f.in), r = applyFilter(s, f), a = await analyse(user, s, r, f);
  const query = filterQuery(f, { year: r.all ? "all" : String(r.year) });
  const lines = (extra: Record<string, string>) => `/spend/lines${filterQuery(f, { year: r.all ? "all" : String(r.year), ...extra })}`;
  const c = s.currency, name = (id: string) => s.supplier.get(id)?.name ?? "?", admin = hasPermission(user, "admin.settings"), open = canOpenSuppliers(user);
  const foreign = a.currencies.filter((x) => x.code !== c).reduce((x, y) => x + y.value, 0);
  const supplierLink = (id: string) => <Link href={lines({ supplier: id })} className="text-blue-700 hover:underline">{name(id)}</Link>;
  const termBar = (t: (typeof a.byTerm)[number]) => ({ key: t.id ?? "none", label: t.name, value: t.value, href: lines({ term: t.id ?? "none" }) });
  const ccyBar = (x: (typeof a.currencies)[number]) => ({ key: x.code, label: x.code, value: x.value, href: lines({ ccy: x.code }) });
  const settings = admin && <Link href="/settings/spend" className="text-blue-700 hover:underline">Change in Settings</Link>;
  // Two bars per line: this period, and below it the period before.
  const versus = (rows: { key: string | null; value: number; before: number }[], label: (k: string | null) => string, param: string) => {
    const max = Math.max(1, ...rows.flatMap((x) => [x.value, x.before])), width = (v: number) => ({ width: `${(Math.max(0, v) / max) * 100}%` });
    const row = (x: (typeof rows)[number]) => (
      <li key={x.key ?? "none"}><Link href={lines({ [param]: x.key ?? "none" })} title={`${label(x.key)}: ${money(x.value, c)}${r.all ? "" : `, before ${money(x.before, c)}`}`} className="flex items-center gap-3 rounded-lg px-1 py-1.5 hover:bg-slate-50">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-blue-50 text-xs font-bold text-blue-800">{x.key ? label(x.key).slice(0, 1).toUpperCase() : "–"}</span>
        <span className="w-28 shrink-0 truncate font-medium text-slate-800">{label(x.key)}</span>
        <span className="min-w-0 flex-1 space-y-0.5"><span className="block h-3 rounded-r bg-[#257de0]" style={width(x.value)} />{!r.all && <span className="block h-1.5 rounded-r bg-slate-300" style={width(x.before)} />}</span>
        <span className="w-24 shrink-0 text-right tabular-nums"><span className="block font-semibold text-slate-900">{short(x.value, c)}</span>{!r.all && <span className="block text-xs text-slate-500">{x.before > 0 ? `${x.value >= x.before ? "+" : "−"}${Math.abs(Math.round((x.value / x.before - 1) * 100))}%` : x.value > 0 ? "new" : "–"}</span>}</span>
      </Link></li>
    );
    return (
      <div className="mt-2 text-sm">
        {!r.all && <p className="mb-1 flex gap-4 text-xs text-slate-600"><span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-[#257de0]" />{r.label}</span><span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-slate-300" />{r.running ? `Same period ${r.year - 1}` : r.beforeLabel}</span></p>}
        <ul>{rows.slice(0, 6).map(row)}</ul>
        {rows.length > 6 && <details><summary className="cursor-pointer text-xs text-blue-700">Show {Math.min(rows.length, 60) - 6} more</summary><ul>{rows.slice(6, 60).map(row)}</ul></details>}
      </div>
    );
  };
  // Payment terms with the same number of days share one column.
  const byDays = new Map<number, { days: number; value: number; ids: string[] }>();
  for (const t of a.byTerm) if (t.days !== null && t.value > 0) { const x = byDays.get(t.days) ?? { days: t.days, value: 0, ids: [] }; x.value += t.value; x.ids.push(t.id!); byDays.set(t.days, x); }
  const columns = [...byDays.values()].sort((x, y) => y.value - x.value).slice(0, 8).sort((x, y) => x.days - y.days), columnMax = Math.max(1, ...columns.map((x) => x.value));
  const after = columns.findIndex((x) => x.days >= (a.averageDays ?? 0)), prev = columns[after - 1], next = columns[after];
  const mark = a.averageDays === null || columns.length < 2 ? null : (after < 0 ? columns.length - 0.5 : after === 0 ? 0.5 : after - 0.5 + (a.averageDays - prev.days) / (next.days - prev.days)) / columns.length;
  const bandMax = Math.max(1, ...a.bands.map((b) => b.suppliers));
  const prices = [...a.dearer.slice(0, 5), ...a.cheaper.slice(0, 3)].sort((x, y) => y.change!.percent - x.change!.percent), priceMax = Math.max(1, ...prices.map((i) => Math.abs(i.change!.percent)));
  const h2 = "font-semibold text-slate-900", note = "mt-2 text-xs text-slate-500", two = "grid items-start gap-4 *:min-w-0 *:overflow-x-auto lg:grid-cols-2";
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader active="analysis" s={s} path="/spend/analysis" manage={manage} filter={f} toSort={unsortedCount(s)} intro="Click any row to see the purchases behind it."><a href={`/spend/export${query}`} className={secondary}>Export Excel</a></SpendHeader>
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={f} path="/spend/analysis" buyers={a.buyerName} />
          <nav aria-label="Parts of this page" className="flex gap-2 overflow-x-auto">
            {[["suppliers", "Suppliers"], ["payment", "Payment"], ["prices", "Prices"], ["risks", "Risks"], ["people", "Buyers and cost centres"]].map(([id, label]) => <a key={id} href={`#${id}`} className="whitespace-nowrap rounded-full bg-slate-200/70 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-[#0c2a52] hover:text-white">{label}</a>)}
          </nav>
          <div id="suppliers" className="scroll-mt-4 gap-4 *:mb-4 *:break-inside-avoid *:overflow-x-auto lg:columns-2">
            <section className={card}>
              <h2 className={h2}>Suppliers by size</h2>
              <p className="text-sm text-slate-600">{a.bands[0].suppliers} of {a.supplierCount} suppliers make only {percent(a.bands[0].value, a.sum)} of the spend.</p>
              <div className="mt-3 grid grid-cols-[1fr_auto_1fr] gap-x-3 text-xs text-slate-500"><span className="text-right">Number of suppliers</span><span className="w-36 text-center">Spend per supplier</span><span>Share of the spend</span></div>
              <div className="text-sm">
                {a.bands.map((b) => (
                  <Link key={b.i} href={lines({ band: String(b.i) })} title={`${bandLabel(s, b.i)}: ${b.suppliers} suppliers, ${money(b.value, c)}`} className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-3 rounded-lg py-1.5 hover:bg-slate-50">
                    <span className="flex items-center justify-end gap-2"><b className="tabular-nums">{b.suppliers}</b><span className="h-7 rounded-l bg-[#84b9f3]" style={{ width: `${(b.suppliers / bandMax) * 75}%` }} /></span>
                    <span className="w-36 text-center text-xs text-blue-700">{bandLabel(s, b.i)}</span>
                    <span className="flex items-center gap-2"><span className="h-7 min-w-0.5 rounded-r bg-[#1b64be]" style={{ width: `${a.sum > 0 ? Math.max(0, b.value / a.sum) * 75 : 0}%` }} /><b className="tabular-nums">{percent(b.value, a.sum)}</b></span>
                  </Link>
                ))}
              </div>
              <p className={note}>{settings}</p>
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Supplier regions</h2>
              {([["Low cost countries", a.regions.low, "1"], ["Other countries", a.regions.high, "0"]] as const).map(([label, g, v]) => (
                <div key={v} className="mt-3">
                  <Link href={lines({ lowcost: v })} className="text-sm font-medium text-blue-700 hover:underline">{label}: {money(g.value, c)}, {percent(g.value, a.sum)}</Link>
                  <Bars currency={c} sum={a.sum} rows={g.rows.map((x) => ({ key: x.region, label: x.region, value: x.value, href: lines({ region: x.region, lowcost: v }) }))} />
                </div>
              ))}
              <p className="mt-2 text-xs text-slate-500">{a.regions.unknown > 0 && <><Link href={lines({ region: "Unknown" })} className="text-blue-700 hover:underline">{money(a.regions.unknown, c)} is with suppliers without a country.</Link> </>}{settings}</p>
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Suppliers with many small orders</h2>
              {a.small.length ? (
                <table className="mt-1 w-full text-left text-sm">
                  <thead className="text-xs text-slate-500"><tr><th className={th}>Supplier</th><th className={numTh}>Orders</th><th className={numTh}>Average order</th><th className={numTh}>Spend</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{a.small.slice(0, 8).map((x) => <tr key={x.supplierId}><td className={td}>{supplierLink(x.supplierId)}</td><td className={num}>{x.count}</td><td className={num}>{money(x.average, c)}</td><td className={num}>{money(x.value, c)}</td></tr>)}</tbody>
                </table>
              ) : <p className="mt-2 text-sm text-slate-500">None. A supplier appears here with 6 or more orders of less than {money(s.bands[0], c)} on average.</p>}
              {a.small.length > 0 && <p className="mt-2 text-xs text-slate-500">Combining these orders saves work and often delivery costs.</p>}
            </section>
            <section className={card}>
              <h2 className="mb-2 font-semibold text-slate-900">Spend by currency</h2>
              <Bars currency={c} sum={a.sum} rows={a.currencies.slice(0, 8).map(ccyBar)} />
              {a.currencies.length > 8 && <details className="mt-1"><summary className="cursor-pointer text-xs text-blue-700">Show {a.currencies.length - 8} more</summary><Bars currency={c} sum={a.sum} rows={a.currencies.slice(8).map(ccyBar)} /></details>}
              <p className={note}>{foreign > 0 ? `${percent(foreign, a.sum)} of this spend changes with exchange rates.` : `All of this spend is in ${c}.`} Each purchase uses the rate of its own day.</p>
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">New suppliers{r.all ? "" : ` in ${r.year}`}</h2>
              {a.fresh === null ? <p className="mt-2 text-sm text-slate-500">{r.all ? "Choose one year to see its new suppliers." : `The app needs purchases from before ${r.year} to know which suppliers are new.${manage ? " You can upload them." : ""}`}</p>
                : a.fresh.length ? <SupplierList rows={[...a.fresh].sort((x, y) => a.totals.get(y)! - a.totals.get(x)!).map((id) => ({ id, node: supplierLink(id), text: money(a.totals.get(id)!, c) }))} /> : <p className="mt-2 text-sm text-slate-500">No new suppliers.</p>}
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Suppliers not used for 12 months</h2>
              {a.unused === null ? <p className="mt-2 text-sm text-slate-500">The app needs purchases from more than 12 months ago to show this.</p>
                : a.unused.length ? <SupplierList rows={[...a.unused].sort((x, y) => (x.last?.getTime() ?? 0) - (y.last?.getTime() ?? 0)).map((x) => ({ id: x.id, node: open ? <Link href={`/suppliers/${x.id}`} className="text-blue-700 hover:underline">{x.name}</Link> : x.name, text: x.last ? `last bought ${formatDate(x.last)}` : "never bought" }))} /> : <p className="mt-2 text-sm text-green-700">✓ You used all your suppliers in the last 12 months.</p>}
            </section>
          </div>
          <div className={two}>
            <section id="payment" className={`scroll-mt-4 ${card}`}>
              <h2 className={h2}>Payment terms</h2>
              <p className="text-sm text-slate-600">{a.averageDays !== null ? <>On average you pay after <b className="text-slate-900">{Math.round(a.averageDays)} days</b>.</> : "Add payment terms to your suppliers to see the average."}</p>
              {columns.length > 0 && (
                <div className="relative mt-4 flex h-52 items-end text-center text-sm">
                  {columns.map((x) => (
                    <Link key={x.days} href={lines({ term: x.ids.join(",") })} title={`${x.days} days: ${money(x.value, c)}`} className="flex h-full flex-1 flex-col items-center justify-end rounded-lg hover:bg-slate-50">
                      <b className="tabular-nums">{percent(x.value, a.sum)}</b><span className="mt-1 w-3/5 max-w-14 rounded-t-md bg-[#257de0]" style={{ height: `${Math.max(1, (x.value / columnMax) * 68)}%` }} /><span className="mt-1 whitespace-nowrap text-xs text-slate-600">{x.days}<span className="max-sm:hidden"> days</span></span>
                    </Link>
                  ))}
                  {mark !== null && <span aria-hidden className="pointer-events-none absolute bottom-5 top-0 border-l-2 border-dashed border-[#f47230]" style={{ left: `${mark * 100}%` }}><span className={`absolute top-0 whitespace-nowrap bg-white/80 px-1 text-xs font-semibold text-slate-800 ${mark > 0.6 ? "right-1" : "left-1"}`}>average</span></span>}
                </div>
              )}
              {a.cash && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{name(a.cash.supplierId)} is paid after {a.cash.days} days. Moving to your average would keep about {money(a.cash.value, c)} more cash in your bank.</p>}
              <details className="mt-2" open={!columns.length}><summary className="cursor-pointer text-xs text-blue-700">Show every payment term</summary><Bars currency={c} sum={a.sum} rows={a.byTerm.map(termBar)} /></details>
            </section>
            <section id="prices" className={`scroll-mt-4 ${card}`}>
              <h2 className={h2}>Price changes</h2>
              <p className="text-sm text-slate-600">{a.dearer.length ? <><b className="text-slate-900">{a.dearer.length} item{a.dearer.length === 1 ? "" : "s"}</b> became more expensive, {a.cheaper.length} cheaper.</> : "No price increases found."} The app compares the same item, supplier and currency.</p>
              {prices.length > 0 && (
                <ul className="mt-3 text-sm">{prices.map((i) => {
                  const p = i.change!.percent, w = (Math.abs(p) / priceMax) * 26;
                  return (
                    <li key={i.itemNo}><Link href={`/spend/items${filterQuery({ item: i.itemNo, in: f.in })}`} title={`${i.itemNo}: ${price(i.change!.first.unitPrice!, i.change!.currency)} → ${price(i.change!.last.unitPrice!, i.change!.currency)}, ${name(i.change!.supplierId)}`} className="flex items-center gap-3 rounded-lg py-1.5 hover:bg-slate-50">
                      <span className="w-36 shrink-0"><span className="block truncate font-medium text-blue-700">{i.itemNo}</span><span className="block truncate text-xs text-slate-500">{i.description || name(i.change!.supplierId)}</span></span>
                      <span className="relative h-7 min-w-0 flex-1"><span className="absolute inset-y-0 left-1/2 border-l border-slate-300" />
                        <span className={`absolute top-3 h-1 ${p > 0 ? "bg-[#dc3c3d]" : "bg-[#257de0]"}`} style={p > 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
                        <b className={`absolute top-1 whitespace-nowrap text-xs leading-5 tabular-nums ${p > 0 ? "text-red-800" : "text-blue-800"}`} style={p > 0 ? { left: `${50 + w + 1}%` } : { right: `${50 + w + 1}%` }}>{p > 0 ? "+" : "−"}{Math.abs(p).toFixed(1)}%</b>
                      </span>
                    </Link></li>
                  );
                })}</ul>
              )}
              {a.dearer.length > 0 && <Link href={`/spend/items${query}&show=dearer`} className="mt-2 inline-block text-xs text-blue-700 hover:underline">See all {a.dearer.length}</Link>}
            </section>
          </div>
          <section id="risks" className="scroll-mt-4">
            <h2 className={`mb-2 ${h2}`}>Risks to look at</h2>
            {a.risks.length ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{a.risks.map((x, i) => { const high = a.sum > 0 && x.value / a.sum >= 0.25; return (
                <Link key={i} href={x.href} className="flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 hover:border-blue-400">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${high ? "bg-red-50 text-red-800" : "bg-amber-100 text-amber-900"}`}>{high ? "!! High" : "! Medium"}</span>
                  <span className="mt-3 text-sm font-semibold text-slate-900">{x.title}</span><span className="text-xl font-bold tracking-tight text-slate-900" title={money(x.value, c)}>{short(x.value, c)}</span>
                  <span className="mb-2 mt-0.5 text-sm text-slate-600">{x.detail}. {x.meaning}.</span><span className="mt-auto text-sm font-semibold text-blue-700">Show →</span>
                </Link>); })}</div>
            ) : <p className="text-sm text-green-700">✓ No large risks found in this selection.</p>}
          </section>
          <div id="people" className={`scroll-mt-4 ${two}`}>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Spend per buyer</h2>
              {a.buyers.some((x) => x.key) ? versus(a.buyers, (k) => (k ? a.buyerName.get(k) ?? "A former user" : "No buyer"), "buyer") : <p className="mt-2 text-sm text-slate-500">No purchase has a buyer yet. They come from the POs you send from this app and from the column Buyer in your files.</p>}
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Spend per cost centre</h2>
              {a.costCentres.some((x) => x.key) ? versus(a.costCentres, (k) => k ?? "No cost centre", "cc") : <p className="mt-2 text-sm text-slate-500">No purchase has a cost centre yet. Buyers can choose one on each PO line.</p>}
            </section>
          </div>
          {r.running && <p className="text-xs text-slate-500">{r.year} is still running, so it is compared with the same months and days of {r.year - 1}.</p>}
        </>
      )}
    </div>
  );
}

function SupplierList({ rows }: { rows: { id: string; node: React.ReactNode; text: string }[] }) {
  const li = (r: (typeof rows)[number]) => <li key={r.id} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{r.node}</span><span className="shrink-0 tabular-nums text-slate-600">{r.text}</span></li>;
  return (
    <div className="text-sm">
      <ul className="mt-1 divide-y divide-slate-100">{rows.slice(0, 6).map(li)}</ul>
      {rows.length > 6 && <details className="mt-1"><summary className="cursor-pointer text-xs text-blue-700">Show {Math.min(rows.length, 200) - 6} more</summary><ul className="divide-y divide-slate-100">{rows.slice(6, 200).map(li)}</ul></details>}
    </div>
  );
}
