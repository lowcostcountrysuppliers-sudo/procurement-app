import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { asTermDefs, getContractTypes, PLACEHOLDERS, TERM_TYPES } from "@/lib/contracts";
import { saveContractType, saveContractTemplate, importContractTemplate, saveTemplateTerms, saveClauseTemplate } from "../actions";
import { getClauses, asIds } from "@/lib/clauses";
import Link from "next/link";
import { moduleOn } from "@/lib/modules";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function ContractTypesPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "contracts")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const [types, templates, counts, clauses] = await Promise.all([
    getContractTypes(user.tenantId, true),
    db.contractTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    db.contract.groupBy({ by: ["typeId"], where: { tenantId: user.tenantId }, _count: true }),
    getClauses(user.tenantId),
  ]);
  const clausePicker = (selected: string[]) => {
    const pos = new Map(selected.map((id, i) => [id, (i + 1) * 10]));
    const ordered = [...clauses].sort((a, b) => (pos.get(a.id) ?? 1000 + a.sortOrder) - (pos.get(b.id) ?? 1000 + b.sortOrder));
    return (
      <div className="grid gap-1 sm:grid-cols-2">
        {ordered.map((c) => (
          <label key={c.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
            <input type="checkbox" name={`clause_${c.id}`} defaultChecked={selected.length ? pos.has(c.id) : true} />
            <input name={`order_${c.id}`} defaultValue={pos.get(c.id) ?? c.sortOrder} aria-label={`Order of ${c.title}`} className="w-12 rounded border border-slate-200 px-1 text-xs" />
            <span className="truncate">{c.title}</span>
          </label>
        ))}
      </div>
    );
  };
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
        <p className="text-sm text-slate-600">Filled in automatically from the contract: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1 rounded bg-slate-100 px-1 text-xs">{`{${p}}`}</code>)}</p>
        <p className="text-sm text-slate-600"><b>Your own contract variables:</b> write any other name in curly brackets in the text, for example <code className="rounded bg-slate-100 px-1 text-xs">{"{Contract day}"}</code> or <code className="rounded bg-slate-100 px-1 text-xs">{"{Volume incentive}"}</code>. Each one becomes a field the buyer must fill in before approval. Use a heading line starting with <code className="rounded bg-slate-100 px-1 text-xs"># </code> for each clause, for example <code className="rounded bg-slate-100 px-1 text-xs"># 3. Price</code>.</p>
        <details className="rounded-xl border-2 border-blue-200 bg-white p-4" open={!templates.length}>
          <summary className="cursor-pointer font-medium text-blue-700">Build a template from the clause library (recommended)</summary>
          <form action={saveClauseTemplate} className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-2"><input name="name" required placeholder="Template name, e.g. Master supply agreement" aria-label="Clause template name" className={`${cell} flex-1`} />{typeSelect(null)}</div>
            <textarea name="intro" rows={2} placeholder="Opening text (optional), e.g. MASTER SUPPLY AGREEMENT" aria-label="Opening text" className={`${cell} block w-full`} />
            <p className="text-xs text-slate-600">Tick the clauses to include. The numbers set the order. Missing a clause? <Link href="/settings/clauses" className="text-blue-700 hover:underline">Add a blank clause in the clause library</Link>.</p>
            {clausePicker([])}
            <button className={saveBtn}>Create template</button>
          </form>
        </details>
        <p className="text-sm text-slate-600">Or use your own template text, without clauses from the library:</p>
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
            <summary className="cursor-pointer text-sm"><b>{t.name}</b> <span className="text-slate-500">· {types.find((x) => x.id === t.typeId)?.name ?? "Any type"} · {asTermDefs(t.terms).length} contract variables · {t.body.length.toLocaleString("en-GB")} characters</span></summary>
            {asTermDefs(t.terms).length > 0 && (
              <form action={saveTemplateTerms} className="mt-3 rounded-lg bg-slate-50 p-3">
                <input type="hidden" name="id" value={t.id} />
                <p className="mb-2 text-sm font-medium text-slate-800">Contract variables in this template</p>
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-slate-500"><th className="pb-1">Term</th><th className="pb-1">Type</th><th className="pb-1">Choices (for a choice list)</th><th className="pb-1">Help text for the buyer</th><th className="pb-1">Required</th></tr></thead>
                  <tbody>
                    {asTermDefs(t.terms).map((d, i) => (
                      <tr key={d.label} className="align-top">
                        <td className="py-1 pr-2 font-medium">{d.label}</td>
                        <td className="py-1 pr-2"><select name={`type_${i}`} defaultValue={d.type} aria-label={`Type of ${d.label}`} className={cell}>{Object.entries(TERM_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                        <td className="py-1 pr-2"><input name={`options_${i}`} defaultValue={d.options?.join(", ") ?? ""} placeholder="e.g. Corporation, LLC, GmbH" aria-label={`Choices for ${d.label}`} className={`${cell} w-full`} /></td>
                        <td className="py-1 pr-2"><input name={`help_${i}`} defaultValue={d.help ?? ""} placeholder="e.g. Day the contract is signed" aria-label={`Help for ${d.label}`} className={`${cell} w-full`} /></td>
                        <td className="py-1 text-center"><input type="checkbox" name={`required_${i}`} defaultChecked={d.required} aria-label={`${d.label} required`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button className={`${saveBtn} mt-2`}>Save variables</button>
              </form>
            )}
            {Array.isArray(t.clauseIds) ? (
              <form action={saveClauseTemplate} className="mt-3 space-y-2">
                <input type="hidden" name="id" value={t.id} />
                <div className="flex gap-2"><input name="name" defaultValue={t.name} required aria-label="Template name" className={`${cell} flex-1`} />{typeSelect(t.typeId)}</div>
                <textarea name="intro" defaultValue={t.intro ?? ""} rows={2} placeholder="Opening text (optional)" aria-label="Opening text" className={`${cell} block w-full`} />
                <p className="text-xs text-slate-600">Built from the clause library: {asIds(t.clauseIds).length} clauses. Edit clause texts in the <Link href="/settings/clauses" className="text-blue-700 hover:underline">clause library</Link>.</p>
                {clausePicker(asIds(t.clauseIds))}
                <div className="flex items-center gap-3"><button className={saveBtn}>Save template</button><label className="flex items-center gap-1 text-xs text-red-600"><input type="checkbox" name="delete" /> Remove this template</label></div>
              </form>
            ) : (
            <form action={saveContractTemplate} className="mt-3 space-y-2">
              <input type="hidden" name="id" value={t.id} />
              <div className="flex gap-2"><input name="name" defaultValue={t.name} required aria-label="Template name" className={`${cell} flex-1`} />{typeSelect(t.typeId)}</div>
              <textarea name="body" defaultValue={t.body} required rows={12} aria-label="Template text" className={`${cell} block w-full font-mono text-xs`} />
              <div className="flex items-center gap-3"><button className={saveBtn}>Save template</button><label className="flex items-center gap-1 text-xs text-red-600"><input type="checkbox" name="delete" /> Remove this template</label></div>
            </form>
            )}
          </details>
        ))}
        {!templates.length && <p className="text-sm text-slate-500">No templates yet.</p>}
      </section>
    </div>
  );
}
