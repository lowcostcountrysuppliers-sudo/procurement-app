import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { saveCategory, addSuggestedCategories } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const [categories, counts] = await Promise.all([
    db.category.findMany({ where: { tenantId: user.tenantId }, orderBy: { code: "asc" } }),
    db.supplier.groupBy({ by: ["categoryId"], where: { tenantId: user.tenantId }, _count: true }),
  ]);
  const glAccounts = await db.glAccount.findMany({ where: { tenantId: user.tenantId, isActive: true }, distinct: ["code"], orderBy: { code: "asc" }, select: { code: true, name: true } });
  const extra = (c?: { kind: string | null; glCode: string | null }) => (
    <>
      <select name="kind" defaultValue={c?.kind ?? ""} aria-label="Direct or indirect" className={cell}><option value="">Direct or indirect?</option><option value="DIRECT">Direct</option><option value="INDIRECT">Indirect</option></select>
      {glAccounts.length > 0 || c?.glCode ? (
        <select name="glCode" defaultValue={c?.glCode ?? ""} aria-label="GL account" className={`${cell} w-44`}><option value="">No GL account</option>
          {c?.glCode && !glAccounts.some((g) => g.code === c.glCode) && <option value={c.glCode}>{c.glCode}</option>}
          {glAccounts.map((g) => <option key={g.code} value={g.code}>{g.code} {g.name}</option>)}</select>
      ) : null}
    </>
  );
  const used = new Map(counts.map((c) => [c.categoryId, c._count]));

  return (
    <div className="max-w-5xl space-y-5">
      <SettingsHeader title="Categories" intro="Give each category a code, e.g. 100 Castings, 110 Forgings, 200 Machining. Switch off a category instead of deleting it, so old records keep it. Direct means it goes into the products you sell, such as raw material. Indirect is everything else, such as IT or travel." error={error} saved={saved} />
      <form action={saveCategory} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
        <label className="text-xs text-slate-500">Code<input name="code" required className={`${cell} mt-1 block w-28`} /></label>
        <label className="flex-1 text-xs text-slate-500">Name<input name="name" required className={`${cell} mt-1 block w-full`} /></label>
        {extra()}
        <button className={saveBtn}>Add category</button>
      </form>
      <div className="rounded-xl border border-slate-200 bg-white">
        {categories.map((c) => (
          <form key={c.id} action={saveCategory} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 last:border-0">
            <input type="hidden" name="id" value={c.id} />
            <input name="code" defaultValue={c.code} required aria-label="Code" className={`${cell} w-28 font-mono`} />
            <input name="name" defaultValue={c.name} required aria-label="Name" className={`${cell} flex-1`} />
            {extra(c)}
            <span className="w-20 text-xs text-slate-500">{used.get(c.id) ?? 0} suppliers</span>
            <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={c.isActive} /> Active</label>
            <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</button>
          </form>
        ))}
        {!categories.length && <p className="px-4 py-8 text-center text-sm text-slate-500">No categories yet. Add your first one above.</p>}
      </div>
      <form action={addSuggestedCategories} className="text-sm text-slate-600">
        Add common categories (Facilities, Insurance, IT, Legal, Recruitment, Maintenance, Cars, Management consulting, Hardware, Software, Raw material, Label, Capital equipment, Hotel, Flight). Codes start at 100; you can change them.{" "}
        <button className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Add suggested categories</button>
      </form>
    </div>
  );
}
