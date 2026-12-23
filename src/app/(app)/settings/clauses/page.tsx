import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { getClauses, asIds } from "@/lib/clauses";
import { PLACEHOLDERS } from "@/lib/contracts";
import { saveClause } from "../actions";
import { moduleOn } from "@/lib/modules";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function ClausesPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "contracts")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const [clauses, templates] = await Promise.all([getClauses(user.tenantId, true), db.contractTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, select: { name: true, clauseIds: true } })]);
  const usedIn = (id: string) => templates.filter((t) => asIds(t.clauseIds).includes(id)).map((t) => t.name);
  return (
    <div className="max-w-4xl space-y-6">
      <SettingsHeader title="Clause library" intro="Each clause is written once here and reused in templates. Changing a clause updates every template that uses it (contracts already created keep their text)." error={error} saved={saved} />
      <p className="text-sm text-slate-600">In the text, <code className="rounded bg-slate-100 px-1 text-xs">{"{Name}"}</code> marks a contract term the buyer fills in, e.g. <code className="rounded bg-slate-100 px-1 text-xs">{"{Lead time (days)}"}</code>. Filled in automatically: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1 rounded bg-slate-100 px-1 text-xs">{`{${p}}`}</code>)}</p>
      <details className="rounded-xl border-2 border-dashed border-blue-200 bg-white p-4" open={!clauses.length}>
        <summary className="cursor-pointer font-medium text-blue-700">+ Blank clause (create a new clause)</summary>
        <form action={saveClause} className="mt-3 space-y-2">
          <input name="title" required placeholder="Clause title, e.g. Confidentiality" aria-label="New clause title" className={`${cell} w-full`} />
          <textarea name="body" rows={5} placeholder="Clause text. Use {Name} for anything the buyer fills in." aria-label="New clause text" className={`${cell} block w-full`} />
          <button className={saveBtn}>Add clause</button>
        </form>
      </details>
      <div className="space-y-2">
        {clauses.map((c, i) => (
          <details key={c.id} className={`rounded-xl border border-slate-200 bg-white p-4 ${c.isActive ? "" : "opacity-60"}`}>
            <summary className="cursor-pointer text-sm"><b>{i + 1}. {c.title}</b>{!c.isActive && <span className="ml-2 text-xs text-slate-500">switched off</span>}<span className="ml-2 text-xs text-slate-500">{usedIn(c.id).length ? `used in ${usedIn(c.id).join(", ")}` : "not used yet"}</span>
              <span className="mt-1 block truncate text-slate-500">{c.body.slice(0, 140)}</span></summary>
            <form action={saveClause} className="mt-3 space-y-2">
              <input type="hidden" name="id" value={c.id} />
              <div className="flex gap-2">
                <input name="title" defaultValue={c.title} required aria-label="Clause title" className={`${cell} flex-1`} />
                <label className="flex items-center gap-1 text-xs text-slate-600">Order <input name="sortOrder" defaultValue={c.sortOrder} aria-label="Order" className={`${cell} w-16`} /></label>
                <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={c.isActive} /> Active</label>
              </div>
              <textarea name="body" defaultValue={c.body} rows={5} aria-label="Clause text" className={`${cell} block w-full`} />
              <button className={saveBtn}>Save clause</button>
            </form>
          </details>
        ))}
      </div>
      <p className="text-sm text-slate-600">Next: <Link href="/settings/contract-types" className="text-blue-700 hover:underline">build a template from these clauses</Link>.</p>
    </div>
  );
}
