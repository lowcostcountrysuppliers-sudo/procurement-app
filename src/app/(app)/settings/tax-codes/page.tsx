import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { saveTaxCode } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

const KINDS = [
  ["STANDARD", "Standard"], ["REDUCED", "Reduced"], ["ZERO", "Zero rated"], ["EXEMPT", "Exempt"], ["REVERSE_CHARGE", "Reverse charge"],
] as const;

function KindSelect({ value }: { value?: string }) {
  return (
    <select name="kind" defaultValue={value ?? "STANDARD"} aria-label="Type" className={`${cell} w-36`}>
      {KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export default async function TaxCodesPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  const ids = [...new Set(user.memberships.map((m) => m.companyId))];
  const companies = await db.company.findMany({
    where: { id: { in: ids } }, orderBy: { name: "asc" },
    include: { taxCodes: { orderBy: [{ isActive: "desc" }, { ratePercent: "desc" }, { code: "asc" }] } },
  });

  return (
    <div className="max-w-4xl space-y-6">
      <SettingsHeader title="Tax codes" intro="Tax rates you can choose on PO lines. Reverse charge codes add no tax to the PO total, because your company accounts for the tax, not the supplier. Switch a code off instead of deleting it." error={error} saved={saved} />
      {companies.map((c) => (
        <section key={c.id} className="space-y-3">
          {companies.length > 1 && <h2 className="font-semibold text-slate-900">{c.name}</h2>}
          <form action={saveTaxCode} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
            <input type="hidden" name="companyId" value={c.id} />
            <label className="text-xs text-slate-500">Code<input name="code" required placeholder="UK-STD" className={`${cell} mt-1 block w-28`} /></label>
            <label className="flex-1 text-xs text-slate-500">Name<input name="name" required placeholder="VAT standard 20%" className={`${cell} mt-1 block w-full`} /></label>
            <label className="text-xs text-slate-500">Rate %<input name="ratePercent" type="number" step="0.001" min={0} max={100} required className={`${cell} mt-1 block w-20`} /></label>
            <label className="text-xs text-slate-500">Type<div className="mt-1"><KindSelect /></div></label>
            <button className={saveBtn}>Add tax code</button>
          </form>
          <div className="rounded-xl border border-slate-200 bg-white">
            {c.taxCodes.map((t) => (
              <form key={t.id} action={saveTaxCode} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 last:border-0">
                <input type="hidden" name="id" value={t.id} /><input type="hidden" name="companyId" value={c.id} />
                <input name="code" defaultValue={t.code} required aria-label="Code" className={`${cell} w-28 font-mono`} />
                <input name="name" defaultValue={t.name} required aria-label="Name" className={`${cell} flex-1`} />
                <input name="ratePercent" type="number" step="0.001" defaultValue={Number(t.ratePercent)} required aria-label="Rate" className={`${cell} w-20`} />
                <KindSelect value={t.kind} />
                <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={t.isActive} /> Active</label>
                <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</button>
              </form>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
