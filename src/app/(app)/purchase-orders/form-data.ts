import { ensureDefaultDepartments } from "@/lib/departments";
import "server-only";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { INCOTERMS, getCategoryOptions, getPaymentTermOptions } from "@/lib/suppliers";
import { redSupplierWarnings } from "@/lib/evaluations";
import { canUseCatalog } from "@/lib/catalog";
import { shipToOf, usesSalesTax } from "@/lib/tax";
import type { PoFormData } from "./po-form";

export async function poFormData(user: CurrentUser, keep: { paymentTermId?: string | null; glAccountIds?: string[]; costCentreIds?: string[]; deliveryAddressId?: string | null } = {}): Promise<Omit<PoFormData, "header" | "lines">> {
  const companyIds = [...new Set(user.memberships.filter((m) => hasPermission(user, "po.manage", m.companyId)).map((m) => m.companyId))];
  await ensureDefaultDepartments(user.tenantId, companyIds);
  const codes = (ids: string[] = []) => ({ where: { companyId: { in: companyIds }, OR: [{ isActive: true }, { id: { in: ids } }] }, orderBy: { code: "asc" as const } });
  const [companies, suppliers, currencies, terms, tcs, cats, departments, glAccounts, costCentres] = await Promise.all([
    db.company.findMany({ where: { id: { in: companyIds } }, include: { deliveryAddresses: { where: { OR: [{ isActive: true }, { id: keep.deliveryAddressId ?? "" }] }, orderBy: { name: "asc" } }, taxCodes: { where: { isActive: true }, orderBy: { ratePercent: "desc" } } }, orderBy: { name: "asc" } }),
    db.supplier.findMany({ where: { tenantId: user.tenantId, status: { in: ["ACTIVE", "DRAFT"] } }, orderBy: { name: "asc" } }),
    db.currency.findMany({ orderBy: { code: "asc" } }),
    getPaymentTermOptions(user.tenantId, keep.paymentTermId),
    db.termsTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    getCategoryOptions(user.tenantId),
    db.department.findMany({ where: { companyId: { in: companyIds } }, orderBy: { name: "asc" } }),
    db.glAccount.findMany(codes(keep.glAccountIds)),
    db.costCentre.findMany(codes(keep.costCentreIds)),
  ]);
  const warnings = await redSupplierWarnings(user);
  return {
    companies: companies.map((c) => ({
      id: c.id, name: c.name, currencyCode: c.currencyCode, defaultShipTo: c.defaultShipTo ?? "", addresses: usesSalesTax(c.countryCode) ? c.deliveryAddresses.map((a) => ({ id: a.id, name: a.name, text: shipToOf(a), rate: Number(a.taxRate) })) : null, glRequired: c.glRequired, costCentreRequired: c.costCentreRequired,
      // Reverse charge: the buyer accounts for the tax, so nothing is added to the supplier's total.
      taxCodes: c.taxCodes.map((t) => t.kind === "REVERSE_CHARGE"
        ? { id: t.id, label: `${t.name} (reverse charge, 0% on PO)`, rate: 0 }
        : { id: t.id, label: `${t.name} (${Number(t.ratePercent)}%)`, rate: Number(t.ratePercent) }),
    })),
    suppliers: suppliers.map((s) => ({
      id: s.id, label: `${s.name} (${s.number})`, currencyCode: s.currencyCode ?? "", paymentTermId: s.paymentTermId ?? "",
      incoterm: s.incoterm ?? "", incotermPlace: s.incotermPlace ?? "", termsTemplateId: s.termsTemplateId ?? "", warning: warnings.get(s.id),
    })),
    currencies: currencies.map((c) => ({ value: c.code, label: c.code })),
    paymentTerms: terms.map((t) => ({ value: t.id, label: t.name })),
    termsTemplates: tcs.map((t) => ({ id: t.id, name: t.name, companyId: t.companyId, isDefault: t.isDefault, body: t.body })),
    departments: departments.map((d) => ({ id: d.id, name: d.name, companyId: d.companyId })),
    useCatalog: canUseCatalog(user) && (await db.catalogItem.count({ where: { tenantId: user.tenantId }, take: 1 })) > 0,
    canEditSettings: hasPermission(user, "admin.settings"),
    categories: cats.map((c) => ({ value: c.id, label: `${c.code} ${c.name}`, glCode: c.glCode ?? "" })),
    glAccounts: glAccounts.map((g) => ({ id: g.id, code: g.code, label: `${g.code} ${g.name}`, companyId: g.companyId })),
    costCentres: costCentres.map((g) => ({ id: g.id, label: `${g.code} ${g.name}`, companyId: g.companyId })),
    incoterms: [...INCOTERMS],
  };
}
