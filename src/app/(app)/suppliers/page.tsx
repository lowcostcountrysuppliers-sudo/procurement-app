import Link from "next/link";
import { canOpenSuppliers, requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_COUNTRIES, SUPPLIER_STATUSES, STATUS_STYLE, REGIONS, regionOf, supplierWhere } from "@/lib/suppliers";

const PAGE_SIZE = 50;


export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canOpenSuppliers(user)) return <p className="text-slate-600">You do not have access to the Supplier Master.</p>;
  const canManage = hasPermission(user, "supplier.manage");
  const { q = "", status = "", country = "", region = "", category = "", page = "1", deleted } = await searchParams;
  const pageNo = Math.max(1, Number(page) || 1);
  const where = supplierWhere(user.tenantId, { q, status, country, region, category });

  // Dashboard figures cover all non-archived suppliers, whatever the filters.
  const base = { tenantId: user.tenantId, status: { not: "ARCHIVED" as const } };
  const [byCountry, byCategory, categories] = await Promise.all([
    db.supplier.groupBy({ by: ["countryCode"], where: base, _count: true }),
    db.supplier.groupBy({ by: ["categoryId"], where: base, _count: true }),
    db.category.findMany({ where: { tenantId: user.tenantId }, orderBy: { code: "asc" } }),
  ]);
  const regionCounts = new Map<string, number>();
  for (const r of byCountry) regionCounts.set(regionOf(r.countryCode), (regionCounts.get(regionOf(r.countryCode)) ?? 0) + r._count);
  const activeTotal = byCountry.reduce((n, r) => n + r._count, 0);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const topCategories = byCategory.sort((x, y) => y._count - x._count).slice(0, 5);

  const [suppliers, total] = await Promise.all([
    db.supplier.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (pageNo - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { paymentTerm: true, category: true, contacts: { where: { isPrimary: true }, take: 1 } },
    }),
    db.supplier.count({ where }),
  ]);
  const countryName = new Map(ALL_COUNTRIES.map((c) => [c.code, c.name]));
  const qs = new URLSearchParams({ q, status, country, region, category }).toString();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Supplier Master</h1>
          <p className="text-sm text-slate-600">{total} supplier{total === 1 ? "" : "s"}</p>
        </div>
        <div className="flex gap-2">
          <a href={`/suppliers/export?${qs}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Export CSV</a>
          {canManage && <Link href="/suppliers/import" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Import</Link>}
          {canManage && <Link href="/suppliers/new" className="rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800">New supplier</Link>}
        </div>
      </div>
      {deleted && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{deleted} was deleted.</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_2fr_2fr]">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Suppliers (not archived)</p>
          <p className="mt-1 text-3xl font-semibold text-slate-900">{activeTotal}</p>
          {(region || category) && <Link href="/suppliers" className="mt-2 inline-block text-sm text-blue-700 hover:underline">Clear filters</Link>}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">By region</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {REGIONS.map((r) => {
              const n = regionCounts.get(r) ?? 0;
              return (
                <li key={r}>
                  <Link href={`/suppliers?region=${encodeURIComponent(r)}`} className={`flex items-center gap-2 rounded px-1 hover:bg-slate-50 ${region === r ? "font-semibold" : ""}`}>
                    <span className="w-32 shrink-0 text-slate-700">{r}</span>
                    <span className="h-2 flex-1 rounded bg-slate-100"><span className="block h-2 rounded bg-blue-600" style={{ width: `${activeTotal ? (n / activeTotal) * 100 : 0}%` }} /></span>
                    <span className="w-8 text-right tabular-nums text-slate-900">{n}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Top categories</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {topCategories.map((c) => {
              const cat = c.categoryId ? catById.get(c.categoryId) : null;
              return (
                <li key={c.categoryId ?? "none"}>
                  <Link href={`/suppliers?category=${c.categoryId ?? "none"}`} className="flex justify-between rounded px-1 hover:bg-slate-50">
                    <span className="truncate text-slate-700">{cat ? `${cat.code} ${cat.name}` : "No category"}</span>
                    <span className="tabular-nums text-slate-900">{c._count}</span>
                  </Link>
                </li>
              );
            })}
            {!topCategories.length && <li className="text-slate-500">No suppliers yet.</li>}
          </ul>
        </div>
      </div>

      <form className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <input name="q" defaultValue={q} placeholder="Search name, number, ERP no., VAT, email…" className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <select name="status" defaultValue={status} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">All except archived</option>
          {SUPPLIER_STATUSES.map((s) => <option key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</option>)}
        </select>
        <select name="country" defaultValue={country} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">All countries</option>
          {ALL_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
        <select name="region" defaultValue={region} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">All regions</option>
          {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <select name="category" defaultValue={category} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">All categories</option>
          <option value="none">No category</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
        </select>
        <button className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white">Search</button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              {["Number", "Name", "Country", "Category", "Currency", "Payment terms", "Primary contact", "Status"].map((h) => (
                <th key={h} className="px-4 py-3 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {suppliers.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-600">{s.number}</td>
                <td className="px-4 py-3">
                  <Link href={`/suppliers/${s.id}`} className="font-medium text-blue-700 hover:underline">{s.name}</Link>
                  {(s.tradingName || s.erpNumber) && (
                    <span className="block text-xs text-slate-500">{[s.tradingName, s.erpNumber && `ERP ${s.erpNumber}`].filter(Boolean).join(" · ")}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-700">{s.countryCode ? countryName.get(s.countryCode) : ""}</td>
                <td className="px-4 py-3 text-slate-700">{s.category && `${s.category.code} ${s.category.name}`}</td>
                <td className="px-4 py-3 text-slate-700">{s.currencyCode}</td>
                <td className="px-4 py-3 text-slate-700">{s.paymentTerm?.name}</td>
                <td className="px-4 py-3 text-slate-700">{s.contacts[0]?.name}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[s.status]}`}>{s.status[0] + s.status.slice(1).toLowerCase()}</span></td>
              </tr>
            ))}
            {!suppliers.length && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                  {q || status || country || region || category ? "No suppliers match your search." : "No suppliers yet. Add one or import your list from a CSV file."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm">
          {pageNo > 1 && <Link href={`/suppliers?${qs}&page=${pageNo - 1}`} className="text-blue-700 hover:underline">Previous</Link>}
          <span className="text-slate-600">Page {pageNo} of {pages}</span>
          {pageNo < pages && <Link href={`/suppliers?${qs}&page=${pageNo + 1}`} className="text-blue-700 hover:underline">Next</Link>}
        </div>
      )}
    </div>
  );
}
