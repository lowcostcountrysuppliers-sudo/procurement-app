import "server-only";
import { db } from "@/lib/db";
import { ALL_COUNTRIES, INCOTERMS, SUPPLIER_STATUSES, getPaymentTerms } from "@/lib/suppliers";

export async function formOptions(tenantId: string) {
  const [currencies, terms] = await Promise.all([db.currency.findMany({ orderBy: { code: "asc" } }), getPaymentTerms(tenantId)]);
  return {
    countries: ALL_COUNTRIES.map((c) => ({ value: c.code, label: c.name })),
    currencies: currencies.map((c) => ({ value: c.code, label: `${c.code} – ${c.name}` })),
    paymentTerms: terms.map((t) => ({ value: t.id, label: t.name })),
    incoterms: [...INCOTERMS],
    statuses: [...SUPPLIER_STATUSES],
  };
}
