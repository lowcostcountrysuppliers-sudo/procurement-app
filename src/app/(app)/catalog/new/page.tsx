import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { BUYABLE, canUseCatalog, catalogCompanies } from "@/lib/catalog";
import { getCategoryOptions } from "@/lib/suppliers";
import { isoDate, today } from "@/lib/dates";
import { ItemForm } from "../item-form";
import { card } from "../ui";

export default async function NewItemPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const user = await requireUser();
  if (!canUseCatalog(user)) return <p className="text-slate-600">The catalog is for buyers and company admins.</p>;
  const { supplier = "" } = await searchParams, own = catalogCompanies(user)[0].currencyCode;
  const [suppliers, categories, currencies] = await Promise.all([
    db.supplier.findMany({ where: { tenantId: user.tenantId, status: { in: [...BUYABLE] } }, orderBy: { name: "asc" }, select: { id: true, name: true, currencyCode: true } }), getCategoryOptions(user.tenantId), db.currency.findMany({ orderBy: { code: "asc" }, select: { code: true } }),
  ]);
  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/catalog" className="text-sm text-blue-700 hover:underline">← Catalog</Link>
      <h1 className="text-2xl font-semibold text-slate-900">New item</h1>
      <p className="text-sm text-slate-600">For many items, it is faster to <Link href="/catalog/upload" className="text-blue-700 underline">upload a price list</Link>.</p>
      <div className={card}>
        <ItemForm values={{ supplierId: suppliers.some((s) => s.id === supplier) ? supplier : "", unit: "pcs" }} suppliers={suppliers.map((s) => ({ value: s.id, label: s.name, currency: s.currencyCode ?? own }))}
          categories={categories.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` }))} currencies={currencies.map((c) => c.code)} today={isoDate(today())} />
      </div>
    </div>
  );
}
