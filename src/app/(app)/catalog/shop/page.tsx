import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canShop, canUseCatalog, shopMembership } from "@/lib/catalog";
import { readFilter, searchShop, SHOP_PAGE, SORTS } from "@/lib/shop";
import { CatalogHeader, input, num, primary, secondary } from "../ui";
import { CompareBar } from "./compare-ticks";
import { ProductCard } from "./parts";
import { ShopFilters, ShopForm } from "./shop-form";

const DAYS = [3, 7, 14, 30];

export default async function ShopPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  const sp = await searchParams, f = readFilter(sp), company = shopMembership(user).company, buyer = canUseCatalog(user);
  const asked = Math.max(1, Math.min(10_000, Math.floor(Number(sp.page)) || 1));
  const { offers, total, facets, categories } = await searchShop(user.tenantId, company, f, asked);
  const pages = Math.max(1, Math.ceil(total / SHOP_PAGE)), page = Math.min(asked, pages);
  const qs = (n: number) => { const q = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (k === "page" ? [] : [v].flat().flatMap((x) => (x ? [[k, x]] : []))))); if (n > 1) q.set("page", String(n)); return q.size ? `?${q}` : ""; };
  const filtered = f.preferred || f.contract || f.picture || f.suppliers.length > 0 || f.min !== null || f.max !== null || f.days !== null;
  const tick = (name: string, label: React.ReactNode, n: number, on: boolean, value = "1") => (
    <label key={name + value} className="flex items-center gap-2 py-1 text-sm text-slate-700"><input type="checkbox" form="shop" name={name} value={value} defaultChecked={on} className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{label}</span><span className="text-xs text-slate-400">{num(n)}</span></label>
  );
  const chosenFirst = [...facets.suppliers].sort((a, b) => Number(f.suppliers.includes(b.id)) - Number(f.suppliers.includes(a.id))), list = (x: typeof chosenFirst) => x.map((s) => tick("supplier", s.name, s.n, f.suppliers.includes(s.id), s.id));
  const empty = !facets.total && !f.q && !f.category;
  return (
    <div className="max-w-7xl space-y-5">
      <CatalogHeader user={user} active="shop" intro={`Everything here comes from suppliers approved by ${company.name}.`} />
      {empty ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">
          <p className="text-base font-medium text-slate-900">There is nothing in the shop yet</p>
          <p className="mt-1">{buyer ? <><Link href="/catalog/upload" className="text-blue-700 underline">Upload a price list</Link> of a supplier with the status Active. Its items with a price appear here.</> : <>The buyers have not added price lists yet. You can <Link href="/catalog/ask" className="text-blue-700 underline">ask the buyer</Link> for what you need.</>}</p>
        </div>
      ) : (
        <>
          <ShopForm key={`${f.q}|${f.category}`}>
            <input name="q" defaultValue={f.q} placeholder="What do you need? Name, part number or supplier…" aria-label="Search the shop" className={`${input} min-w-60 flex-1 !px-4 !py-2.5`} />
            <select name="category" defaultValue={f.category} aria-label="Category" className={`${input} max-w-60 !py-2.5`}><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <button className={`${primary} !px-6`}>Search</button>
          </ShopForm>
          <div className="grid items-start gap-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <ShopFilters key={JSON.stringify([f, page])} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-900">Filter</h2>{filtered && <Link href={`/catalog/shop${f.q || f.category ? `?${new URLSearchParams(Object.entries({ q: f.q, category: f.category }).filter(([, v]) => v))}` : ""}`} className="text-xs text-blue-700 hover:underline">Clear</Link>}</div>
              <div className="mt-1.5">{tick("preferred", "★ Preferred", facets.preferred, f.preferred)}{tick("contract", "Contract price", facets.contract, f.contract)}{tick("picture", "With picture", facets.picture, f.picture)}</div>
              <h3 className="mt-3 text-xs font-semibold text-slate-900">Price per unit ({company.currencyCode})</h3>
              <div className="mt-1.5 flex items-center gap-1.5"><input form="shop" name="min" type="number" min="0" step="any" defaultValue={f.min ?? ""} placeholder="min" aria-label="Lowest price" className={`${input} w-full min-w-0`} />–<input form="shop" name="max" type="number" min="0" step="any" defaultValue={f.max ?? ""} placeholder="max" aria-label="Highest price" className={`${input} w-full min-w-0`} /><button form="shop" className="rounded-md border border-slate-300 px-2 py-1.5 text-sm hover:bg-slate-50">OK</button></div>
              <h3 className="mt-4 text-xs font-semibold text-slate-900">Delivery</h3>
              <select form="shop" name="days" defaultValue={f.days ?? ""} aria-label="Delivery" className={`${input} mt-1.5 w-full`}><option value="">Any time</option>{DAYS.map((d) => <option key={d} value={d}>Within {d} days</option>)}</select>
              <h3 className="mt-4 text-xs font-semibold text-slate-900">Supplier</h3>
              <div className="mt-0.5">{list(chosenFirst.slice(0, 8))}{chosenFirst.length > 8 && <details><summary className="cursor-pointer py-1 text-xs text-blue-700">{chosenFirst.length - 8} more</summary>{list(chosenFirst.slice(8, 200))}</details>}{!chosenFirst.length && <p className="py-1 text-xs text-slate-500">None</p>}</div>
            </ShopFilters>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600">{num(total)} product{total === 1 ? "" : "s"}{f.q && ` for “${f.q}”`}</p>
                <ShopFilters><select key={f.sort} form="shop" name="sort" defaultValue={f.sort} aria-label="Sort" className={input}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></ShopFilters>
              </div>
              {offers.length ? <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{offers.map((o) => <ProductCard key={o.itemId} o={o} />)}</ul>
                : <p className="rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">Nothing found. Try another word{filtered ? " or clear the filter" : ""}, or ask the buyer below.</p>}
              {pages > 1 && (
                <div className="flex items-center justify-end gap-3 text-sm">
                  {page > 1 && <Link href={`/catalog/shop${qs(page - 1)}`} className="text-blue-700 hover:underline">Previous</Link>}
                  <span className="text-slate-600">Page {page} of {num(pages)}</span>
                  {page < pages && <Link href={`/catalog/shop${qs(page + 1)}`} className="text-blue-700 hover:underline">Next</Link>}
                </div>
              )}
              <CompareBar />
              {!buyer && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
                  <div><p className="font-semibold text-slate-900">Not found what you need?</p><p className="text-slate-600">Describe it, and the buyer looks for it at an approved supplier.</p></div>
                  <Link href="/catalog/ask" className={secondary}>Ask the buyer</Link>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
