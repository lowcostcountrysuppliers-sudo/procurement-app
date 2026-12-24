import Link from "next/link";
import { canOpenSuppliers, requireUser } from "@/lib/auth";
import { applyFilter, canManageSpend, canViewSpend, filterQuery, loadSpend, total } from "@/lib/spend";
import { canViewAllPOs, formatDate, formatMoney } from "@/lib/po";
import { Filters, MissingRates, SpendHeader, money, secondary, unsortedCount } from "../ui";

const PAGE_SIZE = 100;

// The purchases behind any number on the other pages.
export default async function SpendLinesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const f = await searchParams;
  const s = await loadSpend(user, f.in), r = applyFilter(s, f);
  const byDate = f.sort === "date";
  const lines = [...r.lines].sort((a, b) => (byDate ? b.date.getTime() - a.date.getTime() : b.value - a.value));
  const pages = Math.max(1, Math.ceil(lines.length / PAGE_SIZE)), page = Math.min(pages, Math.max(1, Number(f.page) || 1));
  const query = filterQuery(f, { year: r.all ? "all" : String(r.year) });
  const link = (extra: Record<string, string>) => `/spend/lines${query}&${new URLSearchParams({ sort: byDate ? "date" : "amount", ...extra })}`;
  const openPOs = canViewAllPOs(user), openSuppliers = canOpenSuppliers(user);
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader active="" s={s} path="/spend/lines" manage={canManageSpend(user)} filter={f} toSort={unsortedCount(s)} intro="The purchases behind the numbers."><a href={`/spend/export${query}`} className={secondary}>Export Excel</a></SpendHeader>
      <MissingRates s={s} />
      <Filters s={s} r={r} f={f} path="/spend/lines" search />
      <p className="text-sm text-slate-700"><b>{money(total(lines), s.currency)}</b> in {lines.length.toLocaleString("en-GB")} purchase{lines.length === 1 ? "" : "s"} from {new Set(lines.map((l) => l.supplierId)).size} supplier{new Set(lines.map((l) => l.supplierId)).size === 1 ? "" : "s"}. Sorted by {byDate ? <Link href={link({ sort: "amount" })} className="text-blue-700 hover:underline">date (change to amount)</Link> : <Link href={link({ sort: "date" })} className="text-blue-700 hover:underline">amount (change to date)</Link>}.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Date", "Supplier", "What", "Category", "GL / cost centre", "PO or invoice"].map((h) => <th key={h} className="px-3 py-3 font-medium">{h}</th>)}<th className="px-3 py-3 text-right font-medium">Amount ({s.currency})</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {lines.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-3 py-2">{formatDate(l.date)}</td>
                <td className="px-3 py-2">{openSuppliers ? <Link href={`/suppliers/${l.supplierId}`} className="text-blue-700 hover:underline">{s.supplier.get(l.supplierId)?.name}</Link> : s.supplier.get(l.supplierId)?.name}</td>
                <td className="px-3 py-2 text-slate-700">{l.itemNo && <Link href={`/spend/items?item=${encodeURIComponent(l.itemNo)}`} className="text-blue-700 hover:underline">{l.itemNo}</Link>}{l.itemNo && l.description ? " · " : ""}{l.description ?? (l.itemNo ? "" : "–")}</td>
                <td className="px-3 py-2">{l.categoryId ? s.category.get(l.categoryId)?.name : <span className="text-amber-700">Not sorted</span>}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600">{[l.gl, l.costCentre].filter(Boolean).join(" / ") || "–"}</td>
                <td className="whitespace-nowrap px-3 py-2">{l.poId && openPOs ? <Link href={`/purchase-orders/${l.poId}`} className="text-blue-700 hover:underline">{l.poNo}</Link> : l.invoiceNo ?? l.poNo ?? "Uploaded"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(l.value, s.currency)}{l.currency !== s.currency && <span className="block text-xs text-slate-500">{formatMoney(l.amount, l.currency)}</span>}</td>
              </tr>
            ))}
            {!lines.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No purchases match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && <div className="flex justify-end gap-3 text-sm">{page > 1 && <Link href={link({ page: String(page - 1) })} className="text-blue-700 hover:underline">Previous</Link>}<span className="text-slate-600">Page {page} of {pages}</span>{page < pages && <Link href={link({ page: String(page + 1) })} className="text-blue-700 hover:underline">Next</Link>}</div>}
    </div>
  );
}
