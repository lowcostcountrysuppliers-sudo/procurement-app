import Link from "next/link";
import { canOpenSuppliers, hasPermission, requireUser } from "@/lib/auth";
import { analyse, applyFilter, canManageSpend, canViewSpend, filterQuery, loadSpend, type SpendFilter } from "@/lib/spend";
import { formatDate } from "@/lib/po";
import { Bars, Filters, MissingRates, NoSpend, SpendHeader, bandLabel, card, money, percent, price, secondary, unsortedCount } from "../ui";

const th = "whitespace-nowrap py-2 pr-3 font-medium", td = "py-2 pr-3", numTh = `${th} text-right`, num = `${td} whitespace-nowrap text-right tabular-nums`;

export default async function SpendAnalysisPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const manage = canManageSpend(user), f: SpendFilter = await searchParams;
  const s = await loadSpend(user), r = applyFilter(s, f), a = await analyse(user, s, r, f);
  const query = filterQuery(f, { year: r.all ? "all" : String(r.year) });
  const lines = (extra: Record<string, string>) => `/spend/lines${filterQuery(f, { year: r.all ? "all" : String(r.year), ...extra })}`;
  const c = s.currency, name = (id: string) => s.supplier.get(id)?.name ?? "?", admin = hasPermission(user, "admin.settings"), open = canOpenSuppliers(user);
  const foreign = a.currencies.filter((x) => x.code !== c).reduce((x, y) => x + y.value, 0);
  const supplierLink = (id: string) => <Link href={lines({ supplier: id })} className="text-blue-700 hover:underline">{name(id)}</Link>;
  // The ten terms with the most spend, shortest first; long lists come from uploaded files.
  const top = new Set([...a.byTerm].sort((x, y) => y.value - x.value).slice(0, 10)), mainTerms = a.byTerm.filter((t) => top.has(t)), otherTerms = a.byTerm.filter((t) => !top.has(t));
  const termBar = (t: (typeof a.byTerm)[number]) => ({ key: t.id ?? "none", label: t.name, value: t.value, href: lines({ term: t.id ?? "none" }) });
  const settings = admin && <Link href="/settings/spend" className="text-blue-700 hover:underline">Change in Settings</Link>;
  const versus = (rows: { key: string | null; value: number; before: number }[], label: (k: string | null) => string, param: string) => (
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-slate-500"><tr><th className={th}></th><th className={numTh}>{r.label}</th>{!r.all && <th className={numTh}>{r.running ? `Same period ${r.year - 1}` : r.beforeLabel}</th>}{!r.all && <th className={numTh}>Change</th>}</tr></thead>
      <tbody className="divide-y divide-slate-100">
        {rows.slice(0, 12).map((x) => (
          <tr key={x.key ?? "none"}><td className={td}><Link href={lines({ [param]: x.key ?? "none" })} className="text-blue-700 hover:underline">{label(x.key)}</Link></td><td className={num}>{money(x.value, c)}</td>{!r.all && <td className={num}>{money(x.before, c)}</td>}{!r.all && <td className={num}>{x.before > 0 ? `${x.value >= x.before ? "+" : "−"}${Math.abs(Math.round((x.value / x.before - 1) * 100))}%` : x.value > 0 ? "new" : "–"}</td>}</tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div className="max-w-6xl space-y-5">
      <SpendHeader active="analysis" manage={manage} filter={f} toSort={unsortedCount(s)} intro="Click any row to see the purchases behind it."><a href={`/spend/export${query}`} className={secondary}>Export Excel</a></SpendHeader>
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={f} path="/spend/analysis" buyers={a.buyerName} />
          <div className="grid gap-4 *:min-w-0 *:overflow-x-auto lg:grid-cols-2">
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Suppliers by size</h2>
              <table className="mt-1 w-full text-left text-sm">
                <thead className="text-xs text-slate-500"><tr><th className={th}>Spend{r.all ? "" : ` in ${r.label}`}</th><th className={numTh}>Suppliers</th><th className={numTh}>Spend</th><th className={numTh}>Share</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {a.bands.map((b) => (
                    <tr key={b.i}><td className={td}>{b.suppliers ? <Link href={lines({ band: String(b.i) })} className="text-blue-700 hover:underline">{bandLabel(s, b.i)}</Link> : bandLabel(s, b.i)}</td><td className={`${num} font-semibold`}>{b.suppliers}</td><td className={num}>{money(b.value, c)}</td><td className={num}>{percent(b.value, a.sum)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500">{a.bands[0].suppliers} of {a.supplierCount} suppliers make only {percent(a.bands[0].value, a.sum)} of the spend. {settings}</p>
            </section>
            <section className={card}>
              <h2 className="mb-2 font-semibold text-slate-900">Payment terms</h2>
              <Bars currency={c} sum={a.sum} rows={mainTerms.map(termBar)} />
              {otherTerms.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-xs text-blue-700">Show {otherTerms.length} more with little spend</summary><Bars currency={c} sum={a.sum} rows={otherTerms.map(termBar)} /></details>}
              <p className="mt-2 text-xs text-slate-500">
                {a.averageDays !== null ? `On average you pay after ${Math.round(a.averageDays)} days.` : "Add payment terms to your suppliers to see the average."}
                {a.cash && <> {name(a.cash.supplierId)} is paid after {a.cash.days} days. Moving to your average would keep about {money(a.cash.value, c)} more cash in your bank.</>}
              </p>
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
              <h2 className="mb-2 font-semibold text-slate-900">Spend by currency</h2>
              <Bars currency={c} sum={a.sum} rows={a.currencies.map((x) => ({ key: x.code, label: x.code, value: x.value, href: lines({ ccy: x.code }) }))} />
              <p className="mt-2 text-xs text-slate-500">{foreign > 0 ? `${percent(foreign, a.sum)} of this spend changes with exchange rates.` : "All of this spend is in your own currency."} Each purchase uses the rate of its own day.</p>
            </section>
          </div>

          <section className={card}>
            <h2 className="font-semibold text-slate-900">Risks to look at</h2>
            {a.risks.length ? (
              <div className="overflow-x-auto"><table className="mt-1 w-full text-left text-sm">
                <thead className="text-xs text-slate-500"><tr><th className={th}>Risk</th><th className={th}>What it means</th><th className={numTh}>Spend</th><th className={th}></th></tr></thead>
                <tbody className="divide-y divide-slate-100">{a.risks.map((x, i) => <tr key={i}><td className={td}><span className="font-medium text-slate-900">{x.title}</span><span className="block text-xs text-slate-500">{x.detail}</span></td><td className={`${td} text-slate-700`}>{x.meaning}</td><td className={num}>{money(x.value, c)}</td><td className="py-2 text-right"><Link href={x.href} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Show</Link></td></tr>)}</tbody>
              </table></div>
            ) : <p className="mt-2 text-sm text-green-700">✓ No large risks found in this selection.</p>}
          </section>

          <div className="grid gap-4 *:min-w-0 *:overflow-x-auto lg:grid-cols-2">
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Items that became more expensive</h2>
              {a.dearer.length ? (
                <table className="mt-1 w-full text-left text-sm">
                  <thead className="text-xs text-slate-500"><tr><th className={th}>Item</th><th className={numTh}>First price</th><th className={numTh}>Last price</th><th className={numTh}>Change</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{a.dearer.slice(0, 6).map((i) => (
                    <tr key={i.itemNo}><td className={td}><Link href={`/spend/items?item=${encodeURIComponent(i.itemNo)}`} className="text-blue-700 hover:underline">{i.itemNo}</Link><span className="block text-xs text-slate-500">{name(i.change!.supplierId)}</span></td><td className={num}>{price(i.change!.first.unitPrice!, i.change!.currency)}</td><td className={num}>{price(i.change!.last.unitPrice!, i.change!.currency)}</td><td className={`${num} font-medium text-red-700`}>+{i.change!.percent.toFixed(1)}%</td></tr>
                  ))}</tbody>
                </table>
              ) : <p className="mt-2 text-sm text-slate-500">No price increases found. The app compares purchases with the same item number, supplier and currency.</p>}
              {a.dearer.length > 0 && <Link href={`/spend/items${query}&show=dearer`} className="mt-2 inline-block text-xs text-blue-700 hover:underline">See all {a.dearer.length}</Link>}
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
              <h2 className="font-semibold text-slate-900">Spend per cost centre</h2>
              {a.costCentres.some((x) => x.key) ? versus(a.costCentres, (k) => k ?? "No cost centre", "cc") : <p className="mt-2 text-sm text-slate-500">No purchase has a cost centre yet. Buyers can choose one on each PO line.</p>}
            </section>
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Spend per buyer</h2>
              {a.buyers.some((x) => x.key) ? versus(a.buyers, (k) => (k ? a.buyerName.get(k) ?? "A former user" : "No buyer"), "buyer") : <p className="mt-2 text-sm text-slate-500">No purchase has a buyer yet. They come from the POs you send from this app and from the column Buyer in your files.</p>}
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
