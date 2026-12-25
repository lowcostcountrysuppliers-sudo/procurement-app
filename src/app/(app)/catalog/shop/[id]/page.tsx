import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canShop, canUseCatalog, shopMembership } from "@/lib/catalog";
import { offerWarnings, startQty } from "@/lib/catalog-shared";
import { sameProducts, shopOffers } from "@/lib/shop";
import { AddToBasket } from "../../add-to-basket";
import { Picture } from "../../picture";
import { PriceCell, card, num, secondary } from "../../ui";
import { Contract, Preferred } from "../parts";

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  const { id } = await params, t = user.tenantId, companyId = shopMembership(user).companyId;
  const [item, [o]] = await Promise.all([db.catalogItem.findFirst({ where: { id, tenantId: t }, select: { id: true, erpKey: true, mfrKey: true, category: { select: { name: true } } } }), shopOffers(t, companyId, [id])]);
  if (!item) notFound();
  const back = <Link href="/catalog/shop" className="text-sm text-blue-700 hover:underline">← Back to the shop</Link>;
  if (!o) return <div className="space-y-4">{back}<p className="text-slate-700">This product is no longer available.</p></div>;
  const others = await sameProducts(t, item), start = startQty(o);
  const rows: [string, React.ReactNode][] = [
    ["Supplier", o.supplierName], ["Supplier part number", o.supplierPartNo], ["Our ERP number", o.erpPartNo], ["Manufacturer", [o.manufacturer, o.manufacturerPartNo].filter(Boolean).join(" ")], ["Category", item.category?.name],
    ["Smallest order", o.minQty && `${num(o.minQty)} ${o.unit}`], ["Sold in packs of", o.packSize && `${num(o.packSize)} ${o.unit}`], ["Delivery", o.leadTimeDays ? `${o.leadTimeDays} days` : "Not known"],
  ];
  return (
    <div className="max-w-5xl space-y-5">
      {back}
      <div className={`${card} grid gap-6 md:grid-cols-[20rem_minmax(0,1fr)]`}>
        <Picture src={o.imageUrl} name={o.description} className="h-72 w-full" />
        <div className="space-y-4">
          <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">{o.description}</h1><p className="mt-2 flex flex-wrap gap-2">{o.preferred && <Preferred />}{o.contract && <Contract />}</p></div>
          <div className="text-lg"><PriceCell o={o} shop /><span className="text-sm text-slate-500">per {o.unit}, without tax</span></div>
          {offerWarnings(o, start).map((w) => <p key={w} className="text-sm text-amber-700">{w}</p>)}
          {(o.price !== null || o.contract) && <AddToBasket itemId={id} label={o.description} start={start} unit={o.unit} />}
          <div className="flex flex-wrap gap-2">
            {others.length > 0 && <Link href={`/catalog/shop/compare?ids=${[id, ...others.slice(0, 3)].join(",")}`} className={secondary}>Compare with {others.length === 1 ? "another supplier" : `${Math.min(3, others.length)} other suppliers`}</Link>}
            {o.link && <a href={o.link} target="_blank" rel="noopener noreferrer" className={secondary}>Product page ↗</a>}
            {canUseCatalog(user) && <Link href={`/catalog/${id}`} className={secondary}>Edit the item and its prices</Link>}
          </div>
          <dl className="grid grid-cols-[10rem_minmax(0,1fr)] gap-y-1.5 border-t border-slate-100 pt-4 text-sm">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="text-slate-900">{v}</dd></div>)}</dl>
        </div>
      </div>
    </div>
  );
}
