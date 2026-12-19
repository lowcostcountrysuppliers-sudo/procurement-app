import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { getPaymentTerms } from "@/lib/suppliers";
import { savePaymentTerm } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function PaymentTermsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams;
  await getPaymentTerms(user.tenantId); // adds the defaults the first time
  const terms = await db.paymentTerm.findMany({ where: { tenantId: user.tenantId }, orderBy: [{ days: "asc" }, { code: "asc" }] });

  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="Payment terms" intro="Add your own terms, e.g. code EOM60, name “60 days end of month”, days 60. Switch off a term instead of deleting it." error={error} saved={saved} />
      <form action={savePaymentTerm} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
        <label className="text-xs text-slate-500">Code<input name="code" required className={`${cell} mt-1 block w-28`} /></label>
        <label className="flex-1 text-xs text-slate-500">Name<input name="name" required className={`${cell} mt-1 block w-full`} /></label>
        <label className="text-xs text-slate-500">Days<input name="days" type="number" min={0} max={365} required className={`${cell} mt-1 block w-20`} /></label>
        <button className={saveBtn}>Add term</button>
      </form>
      <div className="rounded-xl border border-slate-200 bg-white">
        {terms.map((t) => (
          <form key={t.id} action={savePaymentTerm} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 last:border-0">
            <input type="hidden" name="id" value={t.id} />
            <input name="code" defaultValue={t.code} required aria-label="Code" className={`${cell} w-28 font-mono`} />
            <input name="name" defaultValue={t.name} required aria-label="Name" className={`${cell} flex-1`} />
            <input name="days" type="number" defaultValue={t.days} min={0} max={365} required aria-label="Days" className={`${cell} w-20`} />
            <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={t.isActive} /> Active</label>
            <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</button>
          </form>
        ))}
      </div>
    </div>
  );
}
