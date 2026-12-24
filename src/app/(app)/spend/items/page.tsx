import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { applyFilter, canManageSpend, canViewSpend, effectSum, filterQuery, isCheaper, isDearer, itemStats, loadSpend, priceEffect, type ItemStat, type Spend, type SpendFilter, type SpendLine } from "@/lib/spend";
import { formatDate } from "@/lib/po";
import { Filters, MissingRates, NoSpend, SpendHeader, card, money, price, short, unsortedCount } from "../ui";
import { Change, Messages, PriceLine } from "../charts";

const LIMIT = 100;
const TITLE: Record<string, string> = { dearer: "More expensive items", cheaper: "Cheaper items", several: "Items with several suppliers", single: "Items with only one supplier" };

export default async function SpendItemsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const f: SpendFilter = await searchParams, manage = canManageSpend(user);
  const s = await loadSpend(user, f.in);
  const header = <SpendHeader active="items" s={s} path="/spend/items" keep={f.show ? { show: f.show } : {}} manage={manage} filter={f} toSort={unsortedCount(s)} intro="Prices per item number: who you buy from and how the price changes." />;
  if (f.item) {
    const item = itemStats(s.lines.filter((l) => l.itemNo?.toLowerCase() === f.item!.toLowerCase()))[0];
    return <div className="max-w-7xl space-y-5">{header}<Link href={`/spend/items${filterQuery({ in: f.in })}`} className="text-sm text-blue-700 hover:underline">← All items</Link>{item ? <OneItem item={item} s={s} /> : <p className="text-sm text-slate-600">No purchases with this item number.</p>}</div>;
  }
  const r = applyFilter(s, f), show = f.show ?? "";
  // The list shows items bought in the chosen year; the price change looks back to earlier years too.
  const now = new Map(itemStats(r.lines).map((i) => [i.itemNo.toLowerCase(), i]));
  const history = itemStats(r.kept.filter((l) => l.itemNo && now.has(l.itemNo.toLowerCase()) && (r.all || l.date.getUTCFullYear() <= r.year)), (l) => r.all || l.date.getUTCFullYear() === r.year);
  const all = history.map((h) => ({ ...now.get(h.itemNo.toLowerCase())!, change: h.change }));
  const test: Record<string, (i: ItemStat) => boolean> = { dearer: isDearer, cheaper: isCheaper, several: (i) => i.suppliers > 1, single: (i) => i.suppliers === 1 && i.purchases > 1 };
  const rows = all.filter(test[show] ?? (() => true)).sort((a, b) => (show === "dearer" || show === "cheaper" ? priceEffect(b) - priceEffect(a) : b.value - a.value));
  const query = filterQuery(f, { year: r.all ? "all" : String(r.year) }), c = s.currency, max = Math.max(1, ...rows.slice(0, LIMIT).map((i) => i.value));
  const count = (k: string) => { const n = all.filter(test[k]).length; return `${n.toLocaleString("en-GB")} item${n === 1 ? "" : "s"}`; };
  const go = (k: string) => ({ href: `/spend/items${query}${show === k ? "" : `&show=${k}`}`, on: show === k, link: show === k ? "Show all items" : "Show them" });
  const extra = effectSum(all.filter(isDearer), 1), saved = effectSum(all.filter(isCheaper), -1);
  return (
    <div className="max-w-7xl space-y-5">
      {header}
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={f} path="/spend/items" search keep={show ? { show } : {}} />
          <Messages items={[
            { icon: "↗", tone: "red", big: count("dearer"), text: extra > 0 ? `became more expensive. Extra cost about ${short(extra, c)}.` : "became more expensive.", ...go("dearer") },
            { icon: "↘", tone: "green", big: count("cheaper"), text: saved > 0 ? `became cheaper. Saved about ${short(saved, c)}.` : "became cheaper.", ...go("cheaper") },
            { icon: "⇄", tone: "blue", big: count("several"), text: "have several suppliers, so you can compare prices.", ...go("several") },
            { icon: "1", tone: "amber", big: count("single"), text: "have only one supplier and no second source.", ...go("single") },
          ]} />
          <section className={card}>
            <h2 className="font-semibold text-slate-900">{TITLE[show] ?? "All items"} <span className="font-normal text-slate-500">({rows.length.toLocaleString("en-GB")})</span></h2>
            <div className="overflow-x-auto"><table className="mt-2 w-full text-left text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="py-2 pr-3 font-medium">Item</th><th className="hidden px-3 py-2 font-medium sm:table-cell">Price over time</th><th className="px-3 py-2 text-right font-medium">Last price</th><th className="px-3 py-2 text-right font-medium">Change</th><th className="hidden px-3 py-2 font-medium lg:table-cell">Suppliers</th><th className="py-2 pl-3 font-medium">Spend {r.label}</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, LIMIT).map((i) => {
                  const last = i.change?.last ?? i.latest, one = `/spend/items${filterQuery({ item: i.itemNo, in: f.in })}`;
                  return (
                    <tr key={i.itemNo} className="hover:bg-slate-50">
                      <td className="py-2 pr-3"><Link href={one} className="font-semibold text-blue-700 hover:underline">{i.itemNo}</Link>{i.description && <span className="line-clamp-2 max-w-xs text-xs text-slate-600" title={i.description}>{i.description}</span>}</td>
                      <td className="hidden px-3 py-2 sm:table-cell">{i.change ? <Link href={one} title={`${price(i.change.first.unitPrice!, i.change.currency)} → ${price(i.change.last.unitPrice!, i.change.currency)}`}><PriceLine up={i.change.percent > 0} prices={i.change.prices.map((l) => ({ t: l.date.getTime(), v: l.unitPrice! }))} /></Link> : <span className="text-xs text-slate-500">{i.purchases === 1 ? "bought once" : "not comparable"}</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{last ? price(last.unitPrice!, last.currency) : "–"}</td>
                      <td className="px-3 py-2 text-right">{i.change ? <Change percent={i.change.percent} /> : "–"}</td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-slate-700 lg:table-cell">{i.suppliers} supplier{i.suppliers === 1 ? "" : "s"}</td>
                      <td className="py-2 pl-3"><span className="flex items-center gap-2"><span className="hidden w-20 shrink-0 xl:block"><span className="block h-3 rounded-r bg-[#257de0]" style={{ width: `${Math.max(2, (Math.max(0, i.value) / max) * 100)}%` }} /></span><span className="whitespace-nowrap font-semibold tabular-nums" title={money(i.value, c)}>{short(i.value, c)}</span></span></td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">{show || f.q ? "No items here." : "No purchases with an item number. Add item numbers on your PO lines or in the uploaded file."}</td></tr>}
              </tbody>
            </table></div>
          </section>
          {rows.length > LIMIT && <p className="text-sm text-slate-500">The first {LIMIT} of {rows.length.toLocaleString("en-GB")} items are shown. Use the filters or the search to see others.</p>}
          <p className="text-xs text-slate-500">Prices are compared within the same supplier and currency. If an item has several suppliers, you see the one with the largest change. When one item number is used for many different things, only purchases with the same description are compared. A price that is more than 4 times higher or lower is not shown, because it is usually another unit. Uploaded files need a quantity column to show prices.</p>
        </>
      )}
    </div>
  );
}

function OneItem({ item, s }: { item: ItemStat; s: Spend }) {
  const name = (id: string) => s.supplier.get(id)?.name ?? "?";
  const groups = new Map<string, SpendLine[]>();
  for (const l of item.lines) if (l.unitPrice && l.unitPrice > 0) { const k = `${l.supplierId}|${l.currency}`; groups.set(k, [...(groups.get(k) ?? []), l]); }
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-3"><h2 className="text-lg font-semibold text-slate-900">{item.itemNo} <span className="font-normal text-slate-600">{item.description}</span></h2><p className="text-sm text-slate-600">{money(item.value, s.currency)} in {item.purchases} purchase{item.purchases === 1 ? "" : "s"}</p></div>
      <div className="grid gap-4 lg:grid-cols-2">
        {[...groups].map(([k, ls]) => <section key={k} className={card}><h3 className="font-semibold text-slate-900">{name(ls[0].supplierId)}</h3><PriceChart lines={ls} /></section>)}
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Date", "Supplier", "PO or invoice", "Quantity", "Unit price", `Amount (${s.currency})`].map((h, i) => <th key={h} className={`px-3 py-3 font-medium ${i > 2 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{item.lines.toReversed().slice(0, LIMIT).map((l) => (
            <tr key={l.id}><td className="whitespace-nowrap px-3 py-2">{formatDate(l.date)}</td><td className="px-3 py-2">{name(l.supplierId)}</td><td className="px-3 py-2">{l.invoiceNo ?? l.poNo ?? "Uploaded"}</td><td className="px-3 py-2 text-right tabular-nums">{l.quantity?.toLocaleString("en-GB") ?? "–"}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{l.unitPrice ? price(l.unitPrice, l.currency) : "–"}</td><td className="px-3 py-2 text-right tabular-nums">{money(l.value, s.currency)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

// Price over time as a step line: a price stays valid until the next purchase.
function PriceChart({ lines }: { lines: SpendLine[] }) {
  const W = 460, H = 150, L = 8, R = 8, T = 22, B = 22;
  const first = lines[0], last = lines[lines.length - 1], ccy = first.currency;
  const t0 = first.date.getTime(), t1 = Math.max(last.date.getTime(), t0 + 1);
  const max = Math.max(...lines.map((l) => l.unitPrice!)), min = Math.min(...lines.map((l) => l.unitPrice!));
  const x = (l: SpendLine) => (lines.length === 1 ? W / 2 : L + ((l.date.getTime() - t0) / (t1 - t0)) * (W - L - R));
  const y = (l: SpendLine) => (max === min ? (T + H - B) / 2 : T + ((max - l.unitPrice!) / (max - min)) * (H - T - B));
  const path = lines.map((l, i) => (i ? `H${x(l).toFixed(1)}V${y(l).toFixed(1)}` : `M${x(l).toFixed(1)},${y(l).toFixed(1)}`)).join("");
  const p = (last.unitPrice! / first.unitPrice! - 1) * 100;
  return (
    <>
      <p className="text-sm text-slate-600">{lines.length === 1 || first === last ? `One purchase at ${price(first.unitPrice!, ccy)}` : `${price(first.unitPrice!, ccy)} → ${price(last.unitPrice!, ccy)}`}{lines.length > 1 && <span className={`ml-2 font-medium ${p > 0.05 ? "text-red-700" : p < -0.05 ? "text-green-700" : "text-slate-500"}`}>{p >= 0 ? "+" : "−"}{Math.abs(p).toFixed(1)}%</span>}</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`Price from ${formatDate(first.date)} to ${formatDate(last.date)}`}>
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="stroke-slate-200" />
        <path d={path} fill="none" strokeWidth="2" className="stroke-blue-600" />
        {lines.map((l) => <circle key={l.id} cx={x(l)} cy={y(l)} r="4" className="fill-blue-600 stroke-white" strokeWidth="2"><title>{`${formatDate(l.date)}: ${price(l.unitPrice!, ccy)} × ${l.quantity ?? ""}`}</title></circle>)}
        <text x={L} y={H - 6} fontSize="11" className="fill-slate-500">{formatDate(first.date)}</text>
        {lines.length > 1 && <text x={W - R} y={H - 6} fontSize="11" textAnchor="end" className="fill-slate-500">{formatDate(last.date)}</text>}
      </svg>
    </>
  );
}
