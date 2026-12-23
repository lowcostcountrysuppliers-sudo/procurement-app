import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageContracts, canViewContracts, splitSections } from "@/lib/contracts";
import { editClause } from "../../actions";

const ic = "block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600";

export default async function EditClausePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ n?: string; error?: string }> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) notFound();
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId }, include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } } });
  if (!c) notFound();
  const latest = c.versions[0];
  const n = Number(sp.n) || 0;
  const sec = latest?.text && !latest.fileName ? splitSections(latest.text).sections[n] : undefined;
  const canEdit = canManageContracts(user, c.companyId) && ["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status);
  return (
    <div className="max-w-3xl space-y-4">
      <Link href={`/contracts/${id}?tab=items`} className="text-sm text-blue-700 hover:underline">← {c.number} {c.name}</Link>
      <h1 className="text-2xl font-semibold text-slate-900">Edit clause</h1>
      {sp.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {!sec || !canEdit ? <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">This clause cannot be edited here{latest?.fileName ? " (the latest version is an uploaded file: edit that file and upload it again)" : ""}.</p> : (
        <form action={editClause} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="n" value={n} /><input type="hidden" name="versionNo" value={latest.versionNo} />
          <label className="block"><span className="font-medium text-slate-700">Title</span><input name="title" defaultValue={sec.title} required maxLength={150} className={`${ic} mt-1`} /></label>
          <label className="block"><span className="font-medium text-slate-700">Text</span><textarea name="body" defaultValue={sec.body} required rows={12} className={`${ic} mt-1`} /></label>
          <p className="text-xs text-slate-500">Words in {"{curly brackets}"} become terms you fill in on the contract (e.g. {"{Scope description}"}). Saving creates a new version; if both sides had agreed, they need to agree again. Changes here apply to this contract only, not to the clause library.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button name="op" value="save" className="rounded-lg bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Save clause</button>
            <Link href={`/contracts/${id}?tab=items`} className="text-slate-600 hover:underline">Cancel</Link>
            <button name="op" value="remove" className="ml-auto text-red-600 hover:underline">Remove this clause from the contract</button>
          </div>
        </form>
      )}
    </div>
  );
}
