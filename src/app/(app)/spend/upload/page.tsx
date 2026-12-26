import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageSpend, spendCompanyIds } from "@/lib/spend";
import { formatDate } from "@/lib/po";
import { SubmitButton } from "@/components/submit-button";
import { MAX_FILE_MB, MAX_ROWS } from "@/lib/spend-import";
import { removeImport, uploadPurchases } from "../actions";
import { Notice, SpendHeader, card, primary, secondary } from "../ui";

export default async function UploadPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; year?: string; remove?: string }> }) {
  const user = await requireUser();
  if (!canManageSpend(user)) return <p className="text-slate-600">Only buyers and company admins can upload purchases.</p>;
  const sp = await searchParams, ids = spendCompanyIds(user);
  const [companies, imports] = await Promise.all([
    db.company.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    db.spendImport.findMany({ where: { tenantId: user.tenantId, companyId: { in: ids } }, omit: { data: true, file: true }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  const people = new Map((await db.user.findMany({ where: { id: { in: imports.map((i) => i.createdById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return (
    <div className="max-w-5xl space-y-5">
      <SpendHeader active="uploads" manage intro="Add purchases from your ERP, accounting or card statements."><a href="/spend/template" className={secondary}>Download template</a></SpendHeader>
      <Notice msg={sp.msg} error={sp.error} />
      {sp.msg && /^\d{4}$/.test(sp.year ?? "") && <Link href={`/spend?year=${sp.year}`} className={`${primary} inline-block`}>See the purchases of {sp.year}</Link>}
      <form action={uploadPurchases} className={`${card} space-y-4 text-sm`}>
        <ol className="list-decimal space-y-1 pl-5 text-slate-700">
          <li>Export your purchases or supplier invoices to Excel, or fill in the template. One row is one purchase.</li>
          <li>The file needs a <b>supplier</b>, a <b>date</b>, an <b>amount without tax (VAT or sales tax)</b> and a <b>currency</b>. All other columns are optional, and their order does not matter.</li>
          <li>From Apple Numbers, choose File → Export To → Excel. If the file has several sheets, the app finds the one with the purchases.</li>
          <li>Upload it here. You check everything on the next page before it is saved.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-3">
          {companies.length > 1 ? <select name="companyId" aria-label="Company" className="rounded-md border border-slate-300 px-3 py-2">{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select> : <input type="hidden" name="companyId" value={companies[0]?.id} />}
          <input type="file" name="file" accept=".xlsx,.csv" required aria-label="Excel or CSV file" className="file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:font-medium file:text-slate-700 hover:file:bg-slate-50" />
          <SubmitButton className={primary}>Upload and check</SubmitButton>
          <span className="text-xs text-slate-500">Up to {MAX_ROWS.toLocaleString("en-GB")} rows and {MAX_FILE_MB} MB per file</span>
        </div>
      </form>
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["File", "Uploaded", "Purchases", "Left out", ""].map((h, i) => <th key={i} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {imports.map((i) => (
              <tr key={i.id}>
                <td className="px-4 py-3">{i.status === "CHECKING" ? <Link href={`/spend/upload/${i.id}`} className="font-medium text-blue-700 hover:underline">{i.fileName}</Link> : <span className="font-medium text-slate-900">{i.fileName}</span>}{(i.sheets as unknown[]).length > 1 && <span className="block text-xs text-slate-500">Sheet {i.sheetName}</span>}{companies.length > 1 && <span className="block text-xs text-slate-500">{companies.find((c) => c.id === i.companyId)?.name}</span>}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(i.savedAt ?? i.createdAt)}<span className="block text-xs">{people.get(i.createdById)}</span></td>
                <td className="px-4 py-3">{i.status === "CHECKING" ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Not saved yet</span> : i.rowCount.toLocaleString("en-GB")}</td>
                <td className="px-4 py-3 text-slate-600">{i.status === "CHECKING" ? "–" : i.skipped + i.problems}</td>
                <td className="px-4 py-3 text-right">
                  {sp.remove === i.id ? (
                    <form action={removeImport} className="flex items-center justify-end gap-2"><input type="hidden" name="id" value={i.id} /><span className="text-xs text-slate-600">Remove all its purchases?</span><SubmitButton className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white">Yes, remove</SubmitButton><Link href="/spend/upload" className="text-xs text-blue-700 hover:underline">Keep</Link></form>
                  ) : <Link href={`/spend/upload?remove=${i.id}`} className="text-sm text-red-600 hover:underline">Remove</Link>}
                </td>
              </tr>
            ))}
            {!imports.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">No files uploaded yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
