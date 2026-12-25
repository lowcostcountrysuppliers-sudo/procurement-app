import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canShop, shopMembership } from "@/lib/catalog";
import { priceAt, startQty, unitPrice } from "@/lib/catalog-shared";
import { formatMoney } from "@/lib/po";
import { ratesTo, shopOffers } from "@/lib/shop";
import { AddToBasket } from "../../add-to-basket";
import { Picture } from "../../picture";
import { input, num, secondary } from "../../ui";
import { Contract, Preferred } from "../parts";

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ ids?: string; qty?: string }> }) {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  const sp = await searchParams, company = shopMembership(user).company, ids = [...new Set((sp.ids ?? "").split(",").filter(Boolean))].slice(0, 4);
  const offers = await shopOffers(user.tenantId, company.id, ids), rates = await ratesTo(company.currencyCode, offers.flatMap((o) => o.currency ?? []));
  const back = <Link href="/catalog/shop" className="text-sm text-blue-700 hover:underline">← Back to the shop</Link>;
  if (!offers.length) return <div className="space-y-4">{back}<p className="text-slate-700">Tick two or more products in the shop to compare them.</p></div>;
  // A quantity every supplier accepts.
  const qty = Number(sp.qty) > 0 && Number(sp.qty) <= 1e9 ? Number(sp.qty) : Math.max(...offers.map(startQty));
  const cols = offers.map((o) => { const p = priceAt(o, qty), sum = p ? p.price * qty : null; return { o, start: priceAt(o, startQty(o)), p, sum, own: sum !== null && rates[o.currency!] !== undefined ? sum * rates[o.currency!] : null }; });
  // Prices for a box and for a piece cannot be ranked.
  const units = new Set(offers.map((o) => o.unit)), known = cols.flatMap((c) => c.own ?? []), best = units.size === 1 && known.length === cols.length && cols.length > 1 ? Math.min(...known) : null, mixed = new Set(offers.map((o) => o.currency)).size > 1;
  const fastest = Math.min(...offers.map((o) => o.leadTimeDays ?? Infinity)), good = "ml-2 whitespace-nowrap rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800";
  const row = (label: string, cell: (c: (typeof cols)[number]) => React.ReactNode) => <tr key={label}><th scope="row" className="w-40 px-4 py-3 text-left align-top font-normal text-slate-500">{label}</th>{cols.map((c) => <td key={c.o.itemId} className="min-w-48 px-4 py-3 align-top text-slate-900">{cell(c) || "–"}</td>)}</tr>;
  return (
    <div className="max-w-6xl space-y-5">
      {back}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Compare {offers.length} product{offers.length === 1 ? "" : "s"}</h1>
        <form className="flex items-center gap-2 text-sm"><input type="hidden" name="ids" value={ids.join(",")} /><label className="flex items-center gap-2 text-slate-700">How many do you need? <input key={qty} name="qty" type="number" min="0" step="any" defaultValue={qty} className={`${input} w-24`} /></label><button className={secondary}>Show prices</button></form>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead><tr><td />{offers.map((o) => <th key={o.itemId} scope="col" className="px-4 pt-4 text-left align-top"><Picture src={o.imageUrl} name={o.description} className="h-32 w-32" /><Link href={`/catalog/shop/${o.itemId}`} className="mt-2.5 block text-base font-semibold text-slate-900 hover:underline">{o.description}</Link></th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {row("Price", ({ o, start }) => start && <span className="flex flex-wrap items-center gap-2"><b className="text-lg tabular-nums">{unitPrice(start.price, o.currency!)}</b><span className="text-slate-500">/ {o.unit}</span>{start.contract && <Contract />}</span>)}
            {row(`Price for ${num(qty)}`, ({ o, p, sum, own }) => p && <><b className="tabular-nums">{formatMoney(sum!, o.currency!)}</b> <span className="text-slate-500">({unitPrice(p.price, o.currency!)} each)</span>{mixed && own !== null && o.currency !== company.currencyCode && <span className="block text-xs text-slate-500">about {formatMoney(own, company.currencyCode)}</span>}{best !== null && own === best && <span className={good}>Lowest</span>}</>)}
            {row("Supplier", ({ o }) => <span className="flex flex-wrap items-center gap-2">{o.supplierName}{o.preferred && <Preferred />}</span>)}
            {row("Smallest order", ({ o }) => <>{num(startQty(o))} {o.unit}{qty < startQty(o) && <span className="block text-xs text-amber-700">more than you need</span>}{o.packSize ? <span className="block text-xs text-slate-500">in packs of {num(o.packSize)}</span> : null}</>)}
            {row("Delivery", ({ o }) => o.leadTimeDays && <>{o.leadTimeDays} day{o.leadTimeDays === 1 ? "" : "s"}{offers.length > 1 && o.leadTimeDays === fastest && offers.some((x) => x.leadTimeDays !== fastest) && <span className={good}>Fastest</span>}</>)}
            {row("Manufacturer", ({ o }) => [o.manufacturer, o.manufacturerPartNo].filter(Boolean).join(" "))}
            {row("Part number", ({ o }) => o.supplierPartNo)}
            {row("Our ERP number", ({ o }) => o.erpPartNo)}
            {row("", ({ o, p }) => p && <AddToBasket key={qty} itemId={o.itemId} label={`${o.description} from ${o.supplierName}`} start={Math.max(qty, startQty(o))} unit={o.unit} />)}
          </tbody>
        </table>
      </div>
      {units.size > 1 && <p className="text-sm text-amber-700">The units are different ({[...units].join(", ")}), so the prices cannot be compared directly.</p>}
    </div>
  );
}
