import "server-only";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { INCOTERMS, getCategoryOptions, getPaymentTermOptions } from "@/lib/suppliers";
import type { PoFormData } from "./po-form";

export async function poFormData(user: CurrentUser, keep: { paymentTermId?: string | null } = {}): Promise<Omit<PoFormData, "header" | "lines">> {
  const companyIds = [...new Set(user.memberships.filter((m) => hasPermission(user, "po.manage", m.companyId)).map((m) => m.companyId))];
  const [companies, suppliers, currencies, terms, tcs, cats] = await Promise.all([
    db.company.findMany({ where: { id: { in: companyIds } }, include: { taxCodes: { where: { isActive: true }, orderBy: { ratePercent: "desc" } } }, orderBy: { name: "asc" } }),
    db.supplier.findMany({ where: { tenantId: user.tenantId, status: { in: ["ACTIVE", "DRAFT"] } }, orderBy: { name: "asc" } }),
    db.currency.findMany({ orderBy: { code: "asc" } }),
    getPaymentTermOptions(user.tenantId, keep.paymentTermId),
    db.termsTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    getCategoryOptions(user.tenantId),
  ]);
  return {
    companies: companies.map((c) => ({
      id: c.id, name: c.name, currencyCode: c.currencyCode, defaultShipTo: c.defaultShipTo ?? "",
      taxCodes: c.taxCodes.map((t) => ({ id: t.id, label: `${t.name} (${Number(t.ratePercent)}%)`, rate: Number(t.ratePercent) })),
    })),
    suppliers: suppliers.map((s) => ({
      id: s.id, label: `${s.name} (${s.number})`, currencyCode: s.currencyCode ?? "", paymentTermId: s.paymentTermId ?? "",
      incoterm: s.incoterm ?? "", incotermPlace: s.incotermPlace ?? "", termsTemplateId: s.termsTemplateId ?? "",
    })),
    currencies: currencies.map((c) => ({ value: c.code, label: c.code })),
    paymentTerms: terms.map((t) => ({ value: t.id, label: t.name })),
    termsTemplates: tcs.map((t) => ({ id: t.id, name: t.name, companyId: t.companyId, isDefault: t.isDefault })),
    categories: cats.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })),
    incoterms: [...INCOTERMS],
  };
}
