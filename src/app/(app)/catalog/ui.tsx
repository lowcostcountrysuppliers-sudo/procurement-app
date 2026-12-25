import Link from "next/link";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { canUseCatalog, catalogCompanies } from "@/lib/catalog";
import { unitPrice, type Offer } from "@/lib/catalog-shared";

export { Notice, Tile, card, primary, secondary } from "../spend/ui";
export const input = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
export const th = "whitespace-nowrap px-4 py-3 font-medium";
export const num = (v: number) => v.toLocaleString("en-GB", { maximumFractionDigits: 4 });

export async function CatalogHeader({ user, active, intro, children }: { user: CurrentUser; active?: "items" | "shop" | "basket" | "requests" | "upload"; intro: string; children?: React.ReactNode }) {
  const buyer = canUseCatalog(user);
  const [inBasket, questions] = await Promise.all([
    db.catalogBasketItem.count({ where: { userId: user.id } }),
    buyer ? db.purchaseRequest.count({ where: { companyId: { in: catalogCompanies(user).map((c) => c.id) }, status: "ASKED" } }) : 0,
  ]);
  const basket = { key: "basket", href: "/catalog/basket", label: "Basket", count: inBasket }, shop = { key: "shop", href: "/catalog/shop", label: "Shop", count: 0 };
  const tabs = buyer
    ? [{ key: "items", href: "/catalog", label: "Items", count: 0 }, shop, basket, { key: "requests", href: "/catalog/requests", label: "Requests", count: questions }, { key: "upload", href: "/catalog/upload", label: "Price lists", count: 0 }]
    : [shop, basket, { key: "requests", href: "/catalog/requests", label: "My requests", count: 0 }];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Catalog</h1><p className="text-sm text-slate-600">{intro}</p></div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </div>
      <nav className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
        {tabs.map((t) => (
          <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${t.key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
            {t.label}{t.count ? <span className="ml-2 rounded-full bg-blue-700 px-1.5 text-xs text-white">{t.count}</span> : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}

// The price of an item with its quantity prices, and the contract price when there is one.
// In the shop, employees see that a contract gives the price, not its number.
export function PriceCell({ o, shop }: { o: Offer; shop?: boolean }) {
  const c = o.contract && [...o.contract.tiers].sort((a, b) => a.qty - b.qty);
  if (o.price === null && !c) return <span className="text-amber-700">{o.startsOn ? `From ${o.startsOn.split("-").reverse().join("/")}` : "No price"}</span>;
  return (
    <>
      {c && <span className="block font-semibold tabular-nums text-slate-900">{unitPrice(c[0].price, o.currency!)} <span className="ml-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">{shop ? "Contract price" : `Contract ${o.contract!.number}`}</span></span>}
      {c && c[0].qty > 1 && <span className="block text-xs text-slate-500">contract price from {num(c[0].qty)} {o.unit}</span>}
      {o.price !== null && <span className={`block tabular-nums ${c ? "text-xs text-slate-500" : "font-semibold text-slate-900"}`}>{c ? "Price list: " : ""}{unitPrice(o.price, o.currency!)}</span>}
      {!c && o.breaks.map((b) => <span key={b.qty} className="block text-xs tabular-nums text-slate-500">from {num(b.qty)}: {unitPrice(b.price, o.currency!)}</span>)}
      {o.expired && <span className="block text-xs font-medium text-amber-700">Expired {o.validTo!.split("-").reverse().join("/")}</span>}
    </>
  );
}
