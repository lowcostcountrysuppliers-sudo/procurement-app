import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_COUNTRIES, SUPPLIER_STATUSES, STATUS_STYLE } from "@/lib/suppliers";
import type { Prisma } from "@/generated/prisma/client";

const PAGE_SIZE = 50;


export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.read")) return <p className="text-slate-600">You do not have access to the Supplier Master.</p>;
  const canManage = hasPermission(user, "supplier.manage");
  const { q = "", status = "", country = "", page = "1" } = await searchParams;
  const pageNo = Math.max(1, Number(page) || 1);

  const where: Prisma.SupplierWhereInput = { tenantId: user.tenantId };
  if (q) {
    where.OR = ["name", "tradingName", "number", "vatNumber", "email", "category"].map((f) => ({
      [f]: { contains: q, mode: "insensitive" },
    }));
  }
  if ((SUPPLIER_STATUSES as readonly string[]).includes(status)) where.status = status as (typeof SUPPLIER_STATUSES)[number];
  else where.status = { not: "ARCHIVED" };
  if (country) where.countryCode = country;

  const [suppliers, total] = await Promise.all([
    db.supplier.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (pageNo - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { paymentTerm: true, contacts: { where: { isPrimary: true }, take: 1 } },
    }),
    db.supplier.count({ where }),
  ]);
  const countryName = new Map(ALL_COUNTRIES.map((c) => [c.code, c.name]));
  const qs = new URLSearchParams({ q, status, country }).toString();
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

      <form className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <input name="q" defaultValue={q} placeholder="Search name, number, VAT, email…" className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <select name="status" defaultValue={status} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">All except archived</option>
          {SUPPLIER_STATUSES.map((s) => <option key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</option>)}
        </select>
        <select name="country" defaultValue={country} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">All countries</option>
          {ALL_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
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
                <td className="px-4 py-3 font-mono text-xs text-slate-600">{s.number}</td>
                <td className="px-4 py-3">
                  <Link href={`/suppliers/${s.id}`} className="font-medium text-blue-700 hover:underline">{s.name}</Link>
                  {s.tradingName && <span className="block text-xs text-slate-500">{s.tradingName}</span>}
                </td>
                <td className="px-4 py-3 text-slate-700">{s.countryCode ? countryName.get(s.countryCode) : ""}</td>
                <td className="px-4 py-3 text-slate-700">{s.category}</td>
                <td className="px-4 py-3 text-slate-700">{s.currencyCode}</td>
                <td className="px-4 py-3 text-slate-700">{s.paymentTerm?.name}</td>
                <td className="px-4 py-3 text-slate-700">{s.contacts[0]?.name}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[s.status]}`}>{s.status[0] + s.status.slice(1).toLowerCase()}</span></td>
              </tr>
            ))}
            {!suppliers.length && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                  {q || status || country ? "No suppliers match your search." : "No suppliers yet. Add one or import your list from a CSV file."}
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
