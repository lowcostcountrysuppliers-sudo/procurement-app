import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { getContractTypes, PLACEHOLDERS } from "@/lib/contracts";
import { saveContractType, saveContractTemplate, importContractTemplate } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function ContractTypesPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const [types, templates, counts] = await Promise.all([
    getContractTypes(user.tenantId, true),
    db.contractTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    db.contract.groupBy({ by: ["typeId"], where: { tenantId: user.tenantId }, _count: true }),
  ]);
  const used = new Map(counts.map((c) => [c.typeId, c._count]));
  const typeSelect = (value: string | null) => (
    <select name="typeId" defaultValue={value ?? ""} className={cell} aria-label="Contract type">
      <option value="">Any type</option>
      {types.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  );

  return (
    <div className="max-w-4xl space-y-6">
      <SettingsHeader title="Contract types and templates" intro="Rename, add or switch off contract types. Templates create the first draft of a contract; {placeholders} are filled in from the contract." error={error} saved={saved} />

      <section className="space-y-2">
        <h2 className="font-semibold text-slate-900">Contract types</h2>
        <form action={saveContractType} className="flex gap-2 rounded-xl border border-slate-200 bg-white p-4">
          <input name="name" required placeholder="New type, e.g. Framework agreement" aria-label="New contract type" className={`${cell} flex-1`} />
          <button className={saveBtn}>Add type</button>
        </form>
        <div className="rounded-xl border border-slate-200 bg-white">
          {types.map((t) => (
            <form key={t.id} action={saveContractType} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 last:border-0">
              <input type="hidden" name="id" value={t.id} />
              <input name="name" defaultValue={t.name} required aria-label="Type name" className={`${cell} flex-1`} />
              <span className="w-24 text-xs text-slate-500">{used.get(t.id) ?? 0} contracts</span>
              <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={t.isActive} /> Active</label>
              <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</button>
            </form>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-slate-900">Templates</h2>
        <p className="text-sm text-slate-600">Placeholders you can use: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1 rounded bg-slate-100 px-1 text-xs">{`{${p}}`}</code>)}</p>
        <form action={importContractTemplate} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
          <label className="text-xs text-slate-500">Upload a Word file as a template<input type="file" name="file" accept=".docx,.txt" className="mt-1 block text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" /></label>
          <input name="name" placeholder="Template name (optional)" aria-label="Template name" className={cell} />
          {typeSelect(null)}
          <button className={saveBtn}>Upload template</button>
        </form>
        <details className="rounded-xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-medium text-blue-700">Or write a new template</summary>
          <form action={saveContractTemplate} className="mt-3 space-y-2">
            <div className="flex gap-2"><input name="name" required placeholder="Template name, e.g. Standard NDA" aria-label="Template name" className={`${cell} flex-1`} />{typeSelect(null)}</div>
            <textarea name="body" required rows={10} aria-label="Template text" placeholder={"This agreement is made between {Company} and {Supplier} on {Start date}…"} className={`${cell} block w-full font-mono text-xs`} />
            <button className={saveBtn}>Save template</button>
          </form>
        </details>
        {templates.map((t) => (
          <details key={t.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-sm"><b>{t.name}</b> <span className="text-slate-500">· {types.find((x) => x.id === t.typeId)?.name ?? "Any type"} · {t.body.length.toLocaleString("en-GB")} characters</span></summary>
            <form action={saveContractTemplate} className="mt-3 space-y-2">
              <input type="hidden" name="id" value={t.id} />
              <div className="flex gap-2"><input name="name" defaultValue={t.name} required aria-label="Template name" className={`${cell} flex-1`} />{typeSelect(t.typeId)}</div>
              <textarea name="body" defaultValue={t.body} required rows={12} aria-label="Template text" className={`${cell} block w-full font-mono text-xs`} />
              <div className="flex items-center gap-3"><button className={saveBtn}>Save template</button><label className="flex items-center gap-1 text-xs text-red-600"><input type="checkbox" name="delete" /> Remove this template</label></div>
            </form>
          </details>
        ))}
        {!templates.length && <p className="text-sm text-slate-500">No templates yet.</p>}
      </section>
    </div>
  );
}
