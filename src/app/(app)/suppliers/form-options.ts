import "server-only";
import { db } from "@/lib/db";
import { ALL_COUNTRIES, INCOTERMS, SUPPLIER_STATUSES, getPaymentTermOptions, getCategoryOptions } from "@/lib/suppliers";

export async function formOptions(tenantId: string, keep: { paymentTermId?: string | null; categoryId?: string | null } = {}) {
  const [currencies, terms, categories] = await Promise.all([
    db.currency.findMany({ orderBy: { code: "asc" } }),
    getPaymentTermOptions(tenantId, keep.paymentTermId),
    getCategoryOptions(tenantId, keep.categoryId),
  ]);
  return {
    countries: ALL_COUNTRIES.map((c) => ({ value: c.code, label: c.name })),
    currencies: currencies.map((c) => ({ value: c.code, label: `${c.code} – ${c.name}` })),
    paymentTerms: terms.map((t) => ({ value: t.id, label: t.isActive ? t.name : `${t.name} (inactive)` })),
    categories: categories.map((c) => ({ value: c.id, label: `${c.code} – ${c.name}${c.isActive ? "" : " (inactive)"}` })),
    incoterms: [...INCOTERMS],
    statuses: [...SUPPLIER_STATUSES],
  };
}
