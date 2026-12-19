import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { saveTerms } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function TermsPage({ searchParams }: { searchParams: Promise<{ edit?: string; error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const sp = await searchParams;
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const [templates, companies] = await Promise.all([
    db.termsTemplate.findMany({ where: { tenantId: user.tenantId }, orderBy: [{ isDefault: "desc" }, { name: "asc" }], include: { company: true } }),
    db.company.findMany({ where: { id: { in: companyIds } }, orderBy: { name: "asc" } }),
  ]);
  const editing = sp.edit === "new" ? null : templates.find((t) => t.id === sp.edit);
  const showForm = sp.edit === "new" || !!editing;

  return (
    <div className="max-w-4xl space-y-5">
      <SettingsHeader title="Terms & Conditions" intro="Write your purchase T&C once and reuse them on every PO. The default template is used unless a supplier has its own template chosen." error={sp.error} saved={sp.saved} />
      <div className="rounded-xl border border-slate-200 bg-white">
        {templates.map((t) => (
          <div key={t.id} className="flex items-center justify-between border-b border-slate-100 px-4 py-3 last:border-0 text-sm">
            <div>
              <span className="font-medium text-slate-900">{t.name}</span>
              {t.isDefault && <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700">Default</span>}
              {!t.isActive && <span className="ml-2 text-xs text-slate-400">inactive</span>}
              {companies.length > 1 && <span className="ml-2 text-xs text-slate-500">{t.company.name}</span>}
            </div>
            <Link href={`/settings/terms?edit=${t.id}`} className="text-blue-700 hover:underline">Edit</Link>
          </div>
        ))}
        {!templates.length && <p className="px-4 py-6 text-center text-sm text-slate-500">No templates yet.</p>}
      </div>
      {!showForm && <Link href="/settings/terms?edit=new" className={saveBtn}>New template</Link>}
      {showForm && (
        <form action={saveTerms} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm"><span className="font-medium text-slate-700">Name</span>
              <input name="name" defaultValue={editing?.name ?? "General purchase terms"} required className={`${cell} mt-1 block w-full`} /></label>
            <label className="text-sm"><span className="font-medium text-slate-700">Company</span>
              <select name="companyId" defaultValue={editing?.companyId ?? companies[0]?.id} className={`${cell} mt-1 block w-full`}>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></label>
          </div>
          <label className="block text-sm"><span className="font-medium text-slate-700">Terms text</span>
            <textarea name="body" defaultValue={editing?.body ?? ""} rows={16} required placeholder="1. Acceptance. This order is accepted by the supplier..." className={`${cell} mt-1 block w-full font-mono text-xs`} /></label>
          <div className="flex gap-4 text-sm text-slate-700">
            <label className="flex items-center gap-1"><input type="checkbox" name="isDefault" defaultChecked={editing ? editing.isDefault : !templates.length} /> Default template</label>
            {editing && <label className="flex items-center gap-1"><input type="checkbox" name="isActive" defaultChecked={editing.isActive} /> Active</label>}
          </div>
          <div className="flex gap-3">
            <button className={saveBtn}>Save template</button>
            <Link href="/settings/terms" className="px-3 py-1.5 text-sm text-slate-600">Cancel</Link>
          </div>
        </form>
      )}
    </div>
  );
}
