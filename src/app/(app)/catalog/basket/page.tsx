import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { basketOf, canShop, canUseCatalog, catalogCompanies } from "@/lib/catalog";
import { offerWarnings, unitPrice } from "@/lib/catalog-shared";
import { formatMoney } from "@/lib/po";
import { SubmitButton } from "@/components/submit-button";
import { changeBasket } from "../actions";
import { BasketForEmployee } from "./for-employee";
import { CatalogHeader, Notice, card, input, primary, secondary } from "../ui";

export default async function BasketPage({ searchParams }: { searchParams: Promise<{ company?: string; msg?: string; error?: string; made?: string }> }) {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  const sp = await searchParams;
  if (!canUseCatalog(user)) return <BasketForEmployee user={user} msg={sp.msg} />;
  const companies = catalogCompanies(user), company = companies.find((c) => c.id === sp.company) ?? companies[0];
  const [groups, made] = await Promise.all([
    basketOf(user, company.id),
    sp.made ? db.purchaseOrder.findMany({ where: { tenantId: user.tenantId, createdById: user.id, id: { in: sp.made.split(",").slice(0, 50) } }, orderBy: { number: "asc" }, select: { id: true, number: true, supplier: { select: { name: true } } } }) : [],
  ]);
  const ready = groups.filter((g) => !g.blocked).length;
  return (
    <div className="max-w-5xl space-y-5">
      <CatalogHeader user={user} active="basket" intro="Each supplier gets its own draft purchase order." />
      <Notice msg={sp.msg} error={sp.error} />
      {made.length > 0 && (
        <div role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{made.length} draft POs were created. Open each one, add the delivery date and tax, and submit it:
          <ul className="mt-1">{made.map((p) => <li key={p.id}><Link href={`/purchase-orders/${p.id}`} className="font-medium underline">{p.number}</Link> {p.supplier.name}</li>)}</ul></div>
      )}
      {companies.length > 1 && groups.length > 0 && (
        <form className="flex items-center gap-2 text-sm"><label className="flex items-center gap-2 text-slate-700">Order for <select key={company.id} name="company" defaultValue={company.id} className={input}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><button className={secondary}>Change</button></form>
      )}
      {!groups.length ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600"><p className="text-base font-medium text-slate-900">Your basket is empty</p><p className="mt-1"><Link href="/catalog" className="text-blue-700 underline">Find items in the catalog</Link></p></div>
      ) : (
        <form action={changeBasket} className="space-y-5">
          {/* Enter in a quantity field updates the prices; it must not press "Remove". */}
          <button aria-hidden tabIndex={-1} className="sr-only">Update</button>
          {companies.length > 1 && <input type="hidden" name="companyId" value={company.id} />}
          {groups.map((g) => (
            <section key={g.key} className={`${card} overflow-x-auto text-sm`}>
              <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-slate-900">{g.supplier.name}</h2>
                {g.currency && <p className="font-semibold tabular-nums text-slate-900">{formatMoney(g.lines.reduce((a, l) => a + Math.round((l.price?.price ?? 0) * l.qty * 100) / 100, 0), g.currency)} <span className="text-xs font-normal text-slate-500">without tax</span></p>}</div>
              <table className="mt-2 w-full text-left"><thead className="text-xs text-slate-500"><tr>{["Item", "Quantity", "Unit price", "Total", ""].map((h, i) => <th key={i} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100 align-top">{g.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-4"><Link href={`/catalog/${l.offer.itemId}`} className="font-medium text-blue-700 hover:underline">{l.offer.description}</Link><span className="block text-xs text-slate-500">{[l.offer.supplierPartNo, l.offer.erpPartNo && `ERP ${l.offer.erpPartNo}`].filter(Boolean).join(" · ")}</span>{offerWarnings(l.offer, l.qty).map((w) => <span key={w} className="block text-xs text-amber-700">{w}</span>)}</td>
                    <td className="whitespace-nowrap py-2 pr-4"><input key={l.qty} name={`q_${l.id}`} type="number" min="0" step="any" defaultValue={l.qty} aria-label={`Quantity of ${l.offer.supplierPartNo}`} className={`${input} w-28`} /> {l.offer.unit}</td>
                    <td className="whitespace-nowrap py-2 pr-4 tabular-nums">{l.price ? unitPrice(l.price.price, g.currency!) : "–"}{l.price?.contract && <span className="block text-xs text-green-700">Contract {l.price.contract}</span>}</td>
                    <td className="whitespace-nowrap py-2 pr-4 tabular-nums">{l.price ? formatMoney(l.price.price * l.qty, g.currency!) : "–"}</td>
                    <td className="py-2 text-right"><SubmitButton name="remove" value={l.id} className="text-red-600 hover:underline">Remove</SubmitButton></td>
                  </tr>
                ))}</tbody></table>
              <div className="mt-3 flex flex-wrap items-center gap-3">{g.blocked ? <p className="text-amber-700">{g.blocked}</p> : <SubmitButton name="order" value={g.key} className={ready === 1 ? primary : secondary}>Create draft PO</SubmitButton>}</div>
            </section>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            {ready > 1 && <SubmitButton name="order" value="all" className={primary}>Create {ready} draft POs</SubmitButton>}
            <SubmitButton name="update" value="1" className={secondary}>Update prices</SubmitButton>
            <SubmitButton name="remove" value="all" className="text-sm text-red-600 hover:underline">Empty the basket</SubmitButton>
          </div>
        </form>
      )}
    </div>
  );
}
