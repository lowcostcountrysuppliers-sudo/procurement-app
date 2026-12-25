import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BUYABLE, canShop, canUseCatalog, catalogCompanies, loadOffers } from "@/lib/catalog";
import { priceAt, startQty, unitPrice, type Tier } from "@/lib/catalog-shared";
import { getCategoryOptions } from "@/lib/suppliers";
import { formatDate, isoDate, today } from "@/lib/dates";
import { toCompanyCurrency } from "@/lib/po";
import { SubmitButton } from "@/components/submit-button";
import { AddToBasket } from "../add-to-basket";
import { Picture } from "../picture";
import { ItemForm, PriceForm } from "../item-form";
import { switchItem } from "../actions";
import { Notice, PriceCell, card, input, num, secondary } from "../ui";

const cellTh = "whitespace-nowrap py-2 pr-4 font-medium", td = "py-2 pr-4";

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; qty?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!canUseCatalog(user)) redirect(canShop(user) ? `/catalog/shop/${id}` : "/dashboard");
  const sp = await searchParams, t = user.tenantId, company = catalogCompanies(user)[0];
  const item = await db.catalogItem.findFirst({ where: { id, tenantId: t }, include: { supplier: true, category: true, prices: { orderBy: [{ validFrom: "desc" }, { createdAt: "desc" }], take: 100 } } });
  if (!item) notFound();
  const same = [...(item.erpKey ? [{ erpKey: item.erpKey }] : []), ...(item.mfrKey ? [{ mfrKey: item.mfrKey }] : [])];
  const [twins, categories, currencies, people] = await Promise.all([
    same.length ? db.catalogItem.findMany({ where: { tenantId: t, id: { not: id }, isAvailable: true, supplier: { status: { in: [...BUYABLE] } }, OR: same }, take: 50, select: { id: true } }) : [],
    getCategoryOptions(t, item.categoryId), db.currency.findMany({ orderBy: { code: "asc" }, select: { code: true } }),
    db.user.findMany({ where: { tenantId: t, id: { in: item.prices.flatMap((p) => p.createdById ?? []) } }, select: { id: true, name: true } }),
  ]);
  const [offer, ...others] = await loadOffers(t, company.id, [id, ...twins.map((x) => x.id)]);
  const start = startQty(offer), qty = Number(sp.qty) > 0 && Number(sp.qty) <= 1e9 ? Number(sp.qty) : start;
  // Prices in different currencies are compared in the company currency.
  const compare = others.length ? (await Promise.all([offer, ...others].map(async (o) => {
    const p = priceAt(o, qty);
    return { o, p, own: p && o.currency ? await toCompanyCurrency(p.price, o.currency, company.currencyCode) : null };
  }))).sort((a, b) => (a.own ?? Infinity) - (b.own ?? Infinity)) : [];
  // Prices for a box and for a piece cannot be ranked.
  const units = new Set(compare.map((x) => x.o.unit)), best = units.size === 1 && compare.filter((x) => x.own !== null).length > 1 ? compare[0].own : null;
  const now = item.prices.find((p) => p.validFrom <= today())?.id, name = new Map(people.map((p) => [p.id, p.name]));
  const s = (v: unknown) => (v == null ? "" : String(v)), buyable = (BUYABLE as readonly string[]).includes(item.supplier.status);
  return (
    <div className="max-w-4xl space-y-5">
      <Link href="/catalog" className="text-sm text-blue-700 hover:underline">← Catalog</Link>
      <Notice msg={sp.msg} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Picture src={item.imageUrl} name={item.description} className="h-24 w-24" />
        <div className="flex-1">
          <h1 className="text-2xl font-semibold text-slate-900">{item.description}</h1>
          {offer.preferred && <p className="text-sm font-medium text-amber-800">★ Preferred{item.isPreferred ? "" : " (the supplier is preferred)"}</p>}
          <p className="text-sm text-slate-600"><Link href={`/suppliers/${item.supplierId}`} className="text-blue-700 hover:underline">{item.supplier.name}</Link> · {item.supplierPartNo}{item.erpPartNo && ` · ERP ${item.erpPartNo}`}</p>
          {!item.isAvailable && <p className="mt-1 text-sm font-medium text-amber-700">No longer available. Buyers do not find this item.</p>}
          {!buyable && <p className="mt-1 text-sm font-medium text-red-700">{item.supplier.name} is {item.supplier.status.toLowerCase()} and cannot receive POs.</p>}
          {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-700 hover:underline">Product page ↗</a>}
        </div>
        <form action={switchItem}><input type="hidden" name="id" value={id} /><input type="hidden" name="to" value={item.isAvailable ? "off" : "on"} /><SubmitButton className={secondary}>{item.isAvailable ? "Mark as not available" : "Make available again"}</SubmitButton></form>
      </div>

      <section className={`${card} flex flex-wrap items-start gap-x-10 gap-y-4 text-sm`}>
        <div><p className="text-xs text-slate-500">Price per {item.unit}</p><PriceCell o={offer} />{offer.validTo && !offer.expired && <p className="text-xs text-slate-500">until {formatDate(new Date(offer.validTo))}</p>}</div>
        <div><p className="text-xs text-slate-500">Order quantity</p><p>{[offer.minQty && `minimum ${num(offer.minQty)}`, offer.packSize && `packs of ${num(offer.packSize)}`].filter(Boolean).join(", ") || "any"}</p></div>
        <div><p className="text-xs text-slate-500">Delivery</p><p>{offer.leadTimeDays ? `${offer.leadTimeDays} days` : "not known"}</p></div>
        <div><p className="text-xs text-slate-500">Category</p><p>{item.category?.name ?? "–"}</p></div>
        {item.isAvailable && buyable && (offer.price !== null || offer.contract) && <div className="ml-auto"><AddToBasket itemId={id} label={item.supplierPartNo} start={start} unit={item.unit} /></div>}
        {offer.contractNote && <p className="w-full text-amber-700">{offer.contractNote}</p>}
      </section>

      {compare.length > 0 && (
        <section id="compare" className={`${card} overflow-x-auto text-sm`}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><h2 className="font-semibold text-slate-900">Compare suppliers</h2><p className="text-slate-600">The same ERP or manufacturer part number.</p></div>
            <form action={`/catalog/${id}#compare`} className="flex items-center gap-2"><label className="flex items-center gap-2 text-slate-700">For quantity <input key={qty} name="qty" type="number" min="0" step="any" defaultValue={qty} className={`${input} w-28`} /></label><button className={secondary}>Compare</button></form>
          </div>
          <table className="mt-2 w-full text-left"><thead className="text-xs text-slate-500"><tr>{["Supplier", "Price", `In ${company.currencyCode}`, "Unit", "Minimum", "Delivery", ""].map((h, i) => <th key={i} className={cellTh}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 align-top">{compare.map(({ o, p, own }) => (
              <tr key={o.itemId} className={best !== null && own === best ? "bg-green-50" : ""}>
                <td className={`${td} pl-1`}>{o.itemId === id ? <span className="font-medium text-slate-900">{o.supplierName}</span> : <Link href={`/catalog/${o.itemId}?qty=${qty}`} className="font-medium text-blue-700 hover:underline">{o.supplierName}</Link>}<span className="block text-xs text-slate-500">{o.supplierPartNo}</span></td>
                <td className={`${td} whitespace-nowrap tabular-nums`}>{p ? unitPrice(p.price, o.currency!) : "–"}{p?.contract && <span className="block text-xs text-green-700">Contract {p.contract}</span>}{o.expired && !p?.contract && <span className="block text-xs text-amber-700">Expired</span>}</td>
                <td className={`${td} whitespace-nowrap font-medium tabular-nums`}>{own === null ? "–" : unitPrice(Number(own.toPrecision(5)), company.currencyCode)}{best !== null && own === best && <span className="block text-xs text-green-700">Lowest price</span>}</td>
                <td className={td}>{o.unit}</td>
                <td className={td}>{o.minQty ? num(o.minQty) : "–"}{o.minQty && qty < o.minQty ? <span className="block text-xs text-amber-700">more than {num(qty)}</span> : null}</td>
                <td className={`${td} whitespace-nowrap`}>{o.leadTimeDays ? `${o.leadTimeDays} days` : "–"}</td>
                <td className="py-2 text-right">{p && o.itemId !== id && <AddToBasket itemId={o.itemId} label={`${o.supplierPartNo} from ${o.supplierName}`} start={qty} unit={o.unit} />}</td>
              </tr>
            ))}</tbody></table>
          {units.size > 1 && <p className="mt-2 text-xs text-amber-700">The units are different, so the prices cannot be compared directly.</p>}
        </section>
      )}

      <section className={`${card} overflow-x-auto text-sm`}>
        <h2 className="font-semibold text-slate-900">Price history</h2>
        <table className="mt-1 w-full text-left"><thead className="text-xs text-slate-500"><tr>{["Valid from", "Last day", "Price", "Quantity prices", "Entered by"].map((h) => <th key={h} className={cellTh}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 align-top">{item.prices.map((p) => (
            <tr key={p.id}><td className={`${td} whitespace-nowrap`}>{formatDate(p.validFrom)}{p.id === now ? <span className="ml-2 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">Now</span> : p.validFrom > today() ? <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">Later</span> : null}</td>
              <td className={`${td} whitespace-nowrap`}>{formatDate(p.validTo) || "–"}</td><td className={`${td} whitespace-nowrap tabular-nums`}>{unitPrice(Number(p.price), p.currencyCode)}</td>
              <td className={`${td} tabular-nums`}>{(p.breaks as Tier[]).map((b) => `from ${num(b.qty)}: ${unitPrice(b.price, p.currencyCode)}`).join(", ") || "–"}</td><td className={td}>{(p.createdById && name.get(p.createdById)) ?? "–"}<span className="block text-xs text-slate-500">{p.importId ? "price list" : "by hand"}, {formatDate(p.createdAt)}</span></td></tr>
          ))}{!item.prices.length && <tr><td colSpan={5} className="py-4 text-slate-500">No prices yet.</td></tr>}</tbody></table>
        <details className="mt-3"><summary className="cursor-pointer font-medium text-blue-700">Enter a new price</summary><div className="mt-3"><PriceForm key={item.prices[0]?.id ?? "none"} id={id} currencies={currencies.map((c) => c.code)} currency={offer.currency ?? item.supplier.currencyCode ?? company.currencyCode} today={isoDate(today())} /></div></details>
      </section>

      <section className={card}>
        <h2 className="mb-3 font-semibold text-slate-900">Item details</h2>
        <ItemForm key={item.updatedAt.toISOString()} today={isoDate(today())} currencies={[]} categories={categories.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` }))}
          values={{ id, supplierPartNo: item.supplierPartNo, erpPartNo: s(item.erpPartNo), description: item.description, unit: item.unit, categoryId: s(item.categoryId), manufacturer: s(item.manufacturer), manufacturerPartNo: s(item.manufacturerPartNo), minQty: s(item.minQty), packSize: s(item.packSize), leadTimeDays: s(item.leadTimeDays), link: s(item.link), imageUrl: s(item.imageUrl), isPreferred: s(item.isPreferred) }} />
      </section>
    </div>
  );
}
