import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BUYABLE, canUseCatalog } from "@/lib/catalog";
import { MAX_ITEMS, MAX_LIST_MB } from "@/lib/catalog-import";
import { formatDate } from "@/lib/dates";
import { SubmitButton } from "@/components/submit-button";
import { cancelPriceList, undoPriceList, uploadPriceList } from "../actions";
import { CatalogHeader, Notice, card, input, num, primary, secondary, th } from "../ui";

export default async function PriceListsPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; supplier?: string; undo?: string }> }) {
  const user = await requireUser();
  if (!canUseCatalog(user)) return <p className="text-slate-600">The catalog is for buyers and company admins.</p>;
  const sp = await searchParams, t = user.tenantId;
  const [suppliers, lists] = await Promise.all([
    db.supplier.findMany({ where: { tenantId: t, status: { in: [...BUYABLE] } }, orderBy: { name: "asc" }, select: { id: true, name: true, number: true } }),
    db.catalogImport.findMany({ where: { tenantId: t }, omit: { data: true, file: true, options: true }, include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  const people = new Map((await db.user.findMany({ where: { id: { in: lists.map((l) => l.createdById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  // Only the newest saved list of each supplier can be undone.
  const newest = new Map<string, { id: string; at: Date }>();
  for (const l of lists) if (l.savedAt && !(newest.get(l.supplierId) && newest.get(l.supplierId)!.at > l.savedAt)) newest.set(l.supplierId, { id: l.id, at: l.savedAt });
  return (
    <div className="max-w-5xl space-y-5">
      <CatalogHeader user={user} active="upload" intro="Upload a supplier's price list. Upload the new list the same way when prices change."><a href="/catalog/template" download className={secondary}>Download template</a></CatalogHeader>
      <Notice msg={sp.msg} error={sp.error} />
      <form action={uploadPriceList} className={`${card} space-y-4 text-sm`}>
        <ol className="list-decimal space-y-1 pl-5 text-slate-700">
          <li>Use the supplier&apos;s own Excel or CSV file, or fill in the template. One row is one item.</li>
          <li>The file needs a <b>supplier part number</b>, a <b>description</b> and a <b>price</b>. The other columns are optional, and their order does not matter.</li>
          <li>To add only your <b>ERP part numbers</b>, upload a small file with two columns: supplier part number and ERP part number.</li>
          <li>You check everything on the next page before it is saved.</li>
        </ol>
        {suppliers.length ? (
          <div className="flex flex-wrap items-center gap-3">
            <select name="supplierId" required defaultValue={sp.supplier ?? ""} aria-label="Supplier" className={`${input} max-w-72 !px-3 !py-2`}><option value="">Choose a supplier…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.number})</option>)}</select>
            <input type="file" name="file" accept=".xlsx,.csv" required aria-label="Excel or CSV file" className="file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:font-medium file:text-slate-700 hover:file:bg-slate-50" />
            <SubmitButton className={primary}>Upload and check</SubmitButton>
            <span className="text-xs text-slate-500">Up to {num(MAX_ITEMS)} rows and {MAX_LIST_MB} MB</span>
          </div>
        ) : <p>Add a supplier first in the <Link href="/suppliers/new" className="text-blue-700 underline">Supplier Master</Link>.</p>}
      </form>
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Supplier", "File", "Uploaded", "New items", "New prices", "Updated", "Left out", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {lists.map((l) => {
              const open = l.status === "CHECKING";
              return (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-medium"><Link href={`/catalog?supplier=${l.supplierId}`} className="text-blue-700 hover:underline">{l.supplier.name}</Link></td>
                  <td className="px-4 py-3 text-slate-700">{l.fileName}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(l.savedAt ?? l.createdAt)}<span className="block text-xs">{people.get(l.createdById)}</span></td>
                  {open ? <td colSpan={4} className="px-4 py-3"><Link href={`/catalog/upload/${l.id}`} className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 underline">Not saved yet, continue</Link></td> : [l.added, l.priced, l.updated, l.problems].map((v, i) => <td key={i} className="px-4 py-3 tabular-nums text-slate-700">{num(v)}</td>)}
                  <td className="px-4 py-3 text-right">
                    {open ? <form action={cancelPriceList}><input type="hidden" name="id" value={l.id} /><SubmitButton className="text-sm text-red-600 hover:underline">Cancel</SubmitButton></form>
                      : newest.get(l.supplierId)?.id !== l.id ? null
                      : sp.undo === l.id ? (
                        <form action={undoPriceList} className="ml-auto max-w-72 space-y-2 text-left"><input type="hidden" name="id" value={l.id} />
                          <p className="text-xs text-slate-600">This removes the prices of this list and the items it added. Changed descriptions and numbers stay.</p>
                          <span className="flex items-center gap-3"><SubmitButton className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white">Yes, undo</SubmitButton><Link href="/catalog/upload" className="text-xs text-blue-700 hover:underline">Keep</Link></span></form>
                      ) : <Link href={`/catalog/upload?undo=${l.id}`} className="text-sm text-red-600 hover:underline">Undo</Link>}
                  </td>
                </tr>
              );
            })}
            {!lists.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">No price lists uploaded yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
