import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { hasPermission, requireUser } from "@/lib/auth";
import { adminCompanies } from "@/lib/books-access";
import { db } from "@/lib/db";
import { shipToOf, usesSalesTax } from "@/lib/tax";
import { saveDeliveryAddress } from "../actions";
import { cell, saveBtn, SettingsHeader } from "../ui";

type Address = { id: string; name: string; address: string; taxRate: unknown; isActive: boolean };

export default async function SalesTaxPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser(), companies = adminCompanies(user).filter((c) => usesSalesTax(c.countryCode));
  if (!hasPermission(user, "admin.settings") || !companies.length) redirect("/settings");
  const sp = await searchParams, all = await db.deliveryAddress.findMany({ where: { companyId: { in: companies.map((c) => c.id) } }, orderBy: [{ isActive: "desc" }, { name: "asc" }] });
  const fields = (a: Address | null, usual: boolean) => (
    <>
      <label className="text-xs text-slate-500">Name<input name="name" required maxLength={80} defaultValue={a?.name} placeholder="Austin plant" className={`${cell} mt-1 block w-44 text-slate-900`} /></label>
      <label className="min-w-56 flex-1 text-xs text-slate-500">Address<textarea name="address" required rows={2} maxLength={400} defaultValue={a?.address} placeholder={"1200 Mill Road\nAustin, TX 78701"} className={`${cell} mt-1 block w-full text-slate-900`} /></label>
      <label className="text-xs text-slate-500">Sales tax %<input name="taxRate" required inputMode="decimal" defaultValue={a ? String(Number(a.taxRate)) : ""} placeholder="8.25" className={`${cell} mt-1 block w-20 text-slate-900`} /></label>
      <span className="space-y-1 pt-4 text-xs text-slate-600">
        <label className="flex items-center gap-1.5"><input type="checkbox" name="usual" defaultChecked={usual} /> Usual address</label>
        {a && <label className="flex items-center gap-1.5"><input type="checkbox" name="isActive" defaultChecked={a.isActive} /> Active</label>}
      </span>
    </>
  );
  return (
    <div className="max-w-4xl space-y-6">
      <SettingsHeader title="Delivery addresses and sales tax" intro="One sales tax rate for each place where goods are delivered. On an order, the tax follows the address. The usual address is filled in on every new order." error={sp.error} saved={sp.saved} />
      <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-slate-700">The app does not look up rates. Ask your accountant or the tax website of the state. The tax on an order is an estimate: what the supplier prints on the invoice counts.</p>
      {companies.map((c) => {
        const mine = all.filter((a) => a.companyId === c.id);
        return (
          <section key={c.id} className="space-y-3">
            {companies.length > 1 && <h2 className="font-semibold text-slate-900">{c.name}</h2>}
            {mine.length > 0 && <div className="rounded-xl border border-slate-200 bg-white">{mine.map((a) => (
              <form key={`${a.id}${a.name}${a.taxRate}${a.isActive}${c.defaultShipTo === shipToOf(a)}`} action={saveDeliveryAddress} aria-label={a.name} className={`flex flex-wrap items-start gap-3 border-b border-slate-100 p-4 last:border-0 ${a.isActive ? "" : "opacity-60"}`}>
                <input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="id" value={a.id} />
                {fields(a, c.defaultShipTo === shipToOf(a))}
                <SubmitButton className="mt-4 rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</SubmitButton>
              </form>
            ))}</div>}
            <form key={mine.length} action={saveDeliveryAddress} aria-label="New address" className="flex flex-wrap items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <input type="hidden" name="companyId" value={c.id} />
              {fields(null, !mine.length)}
              <SubmitButton className={`${saveBtn} mt-4`}>Add address</SubmitButton>
            </form>
          </section>
        );
      })}
    </div>
  );
}
