import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BUYABLE, canShop, canUseCatalog, catalogCompanies, catalogWhere, loadOffers, type CatalogFilter } from "@/lib/catalog";
import { startQty } from "@/lib/catalog-shared";
import { AddToBasket } from "./add-to-basket";
import { CatalogHeader, Notice, PriceCell, input, num, primary, secondary, th } from "./ui";

const PAGE = 50;

export default async function CatalogPage({ searchParams }: { searchParams: Promise<CatalogFilter & { page?: string; msg?: string }> }) {
  const user = await requireUser();
  if (!canUseCatalog(user)) redirect(canShop(user) ? "/catalog/shop" : "/dashboard");
  const sp = await searchParams, f = { q: sp.q ?? "", supplier: sp.supplier ?? "", category: sp.category ?? "", show: sp.show ?? "" };
  const t = user.tenantId, where = catalogWhere(t, f);
  const [total, any, suppliers, categories] = await Promise.all([
    db.catalogItem.count({ where }), db.catalogItem.count({ where: { tenantId: t } }),
    db.supplier.findMany({ where: { tenantId: t, status: { in: [...BUYABLE] }, catalogItems: { some: {} } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.category.findMany({ where: { tenantId: t, catalogItems: { some: {} } }, orderBy: { code: "asc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE)), page = Math.min(pages, Math.max(1, Math.floor(Number(sp.page)) || 1));
  const rows = await db.catalogItem.findMany({ where, orderBy: [{ description: "asc" }, { id: "asc" }], skip: (page - 1) * PAGE, take: PAGE, select: { id: true, erpKey: true, mfrKey: true, supplierId: true } });
  const offers = await loadOffers(t, catalogCompanies(user)[0].id, rows.map((r) => r.id));
  // How many other suppliers offer the same item.
  const erp = rows.flatMap((r) => r.erpKey ?? []), mfr = rows.flatMap((r) => r.mfrKey ?? []);
  const twins = erp.length + mfr.length ? await db.catalogItem.findMany({ where: { tenantId: t, isAvailable: true, supplier: { status: { in: [...BUYABLE] } }, OR: [{ erpKey: { in: erp } }, { mfrKey: { in: mfr } }] }, select: { erpKey: true, mfrKey: true, supplierId: true } }) : [];
  const others = new Map(rows.map((r) => [r.id, new Set(twins.filter((x) => x.supplierId !== r.supplierId && ((r.erpKey && x.erpKey === r.erpKey) || (r.mfrKey && x.mfrKey === r.mfrKey))).map((x) => x.supplierId)).size]));
  const category = new Map(categories.map((c) => [c.id, c.name]));
  const qs = (page?: number) => { const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v)); if (page && page > 1) q.set("page", String(page)); return q.size ? `?${q}` : ""; };
  const filtered = Object.values(f).some(Boolean);
  return (
    <div className="space-y-5">
      <CatalogHeader user={user} active="items" intro="Find items from your suppliers' price lists and put them in your basket.">
        {any > 0 && <a href={`/catalog/export${qs()}`} className={secondary}>Export Excel</a>}
        <Link href={`/catalog/new${f.supplier ? `?supplier=${f.supplier}` : ""}`} className={secondary}>New item</Link>
        <Link href={`/catalog/upload${f.supplier ? `?supplier=${f.supplier}` : ""}`} className={primary}>Upload price list</Link>
      </CatalogHeader>
      <Notice msg={sp.msg} />
      {any === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">
          <p className="text-base font-medium text-slate-900">The catalog is empty</p>
          <p className="mt-1"><Link href="/catalog/upload" className="text-blue-700 underline">Upload the first price list</Link> of a supplier from Excel or CSV. Buyers can then search all prices in one place.</p>
        </div>
      ) : (
        <>
          <form className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <input key={f.q} name="q" defaultValue={f.q} placeholder="Name, ERP part number, supplier part number, manufacturer, supplier…" aria-label="Search the catalog" className={`${input} min-w-60 flex-1 !px-3 !py-2`} />
            {([["supplier", "Supplier", "All suppliers", suppliers.map((s) => [s.id, s.name])], ["category", "Category", "All categories", [...categories.map((c) => [c.id, `${c.code} ${c.name}`]), ["none", "No category"]]], ["show", "Show", "Available items", [["noerp", "Without an ERP part number"], ["off", "No longer available"]]]] as [keyof typeof f, string, string, string[][]][]).map(([name, label, all, list]) => (
              <select key={`${name}-${f[name]}`} name={name} defaultValue={f[name]} aria-label={label} className={`${input} max-w-60 !py-2`}><option value="">{all}</option>{list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            ))}
            <button className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white">Search</button>
            {filtered && <Link href="/catalog" className="self-center text-sm text-blue-700 hover:underline">Clear</Link>}
          </form>
          <p className="text-sm text-slate-600">{num(total)} item{total === 1 ? "" : "s"}</p>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Item", "ERP part no.", "Supplier", "Price", "Unit", "Order quantity", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {offers.map((o) => (
                  <tr key={o.itemId}>
                    <td className="px-4 py-3"><Link href={`/catalog/${o.itemId}`} className="font-medium text-blue-700 hover:underline">{o.description}</Link>{o.preferred && <span className="ml-2 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">★ Preferred</span>}<span className="block text-xs text-slate-500">{[o.supplierPartNo, [o.manufacturer, o.manufacturerPartNo].filter(Boolean).join(" "), o.categoryId && category.get(o.categoryId)].filter(Boolean).join(" · ")}</span></td>
                    <td className="whitespace-nowrap px-4 py-3">{o.erpPartNo ?? <span className="text-slate-400">–</span>}</td>
                    <td className="px-4 py-3 text-slate-700">{o.supplierName}{others.get(o.itemId)! > 0 && <Link href={`/catalog/${o.itemId}#compare`} className="block text-xs font-medium text-blue-700 hover:underline">Compare {others.get(o.itemId)! + 1} suppliers</Link>}</td>
                    <td className="whitespace-nowrap px-4 py-3"><PriceCell o={o} /></td>
                    <td className="px-4 py-3 text-slate-700">{o.unit}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">{o.minQty && <span className="block">Minimum {num(o.minQty)}</span>}{o.packSize && <span className="block">Packs of {num(o.packSize)}</span>}{o.leadTimeDays && <span className="block">{o.leadTimeDays} day{o.leadTimeDays === 1 ? "" : "s"}</span>}{!o.minQty && !o.packSize && !o.leadTimeDays && <span className="text-slate-400">–</span>}</td>
                    <td className="px-4 py-3">{o.available && (o.price !== null || o.contract) && <AddToBasket itemId={o.itemId} label={o.supplierPartNo} start={startQty(o)} unit={o.unit} />}</td>
                  </tr>
                ))}
                {!offers.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No items match your search.</td></tr>}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-end gap-3 text-sm">
              {page > 1 && <Link href={`/catalog${qs(page - 1)}`} className="text-blue-700 hover:underline">Previous</Link>}
              <span className="text-slate-600">Page {page} of {num(pages)}</span>
              {page < pages && <Link href={`/catalog${qs(page + 1)}`} className="text-blue-700 hover:underline">Next</Link>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
