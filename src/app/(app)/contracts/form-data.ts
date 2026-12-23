import { getClauses } from "@/lib/clauses";
import { ensureDefaultDepartments } from "@/lib/departments";
import "server-only";
import { db } from "@/lib/db";
import { type CurrentUser } from "@/lib/auth";
import { canManageContracts, getContractTypes } from "@/lib/contracts";
import { getCategoryOptions, INCOTERMS } from "@/lib/suppliers";
import type { ContractFormData } from "./contract-form";

export async function contractFormData(user: CurrentUser, values: Record<string, string>, excludeId?: string): Promise<ContractFormData> {
  const companyIds = [...new Set(user.memberships.filter((m) => canManageContracts(user, m.companyId)).map((m) => m.companyId))];
  await ensureDefaultDepartments(user.tenantId, companyIds);
  const [companies, suppliers, types, cats, members, departments, parents, currencies, templates, paymentTerms] = await Promise.all([
    db.company.findMany({ where: { id: { in: companyIds } }, orderBy: { name: "asc" } }),
    db.supplier.findMany({ where: { tenantId: user.tenantId, OR: [{ status: { in: ["ACTIVE", "DRAFT"] } }, { id: values.supplierId || "-" }] }, orderBy: { name: "asc" } }),
    getContractTypes(user.tenantId),
    getCategoryOptions(user.tenantId),
    db.membership.findMany({ where: { companyId: { in: companyIds }, user: { isActive: true } }, include: { user: true, role: true } }),
    db.department.findMany({ where: { companyId: { in: companyIds } }, orderBy: { name: "asc" } }),
    db.contract.findMany({ where: { tenantId: user.tenantId, id: { not: excludeId ?? "-" }, status: { notIn: ["ENDED", "TERMINATED"] } }, select: { id: true, number: true, name: true }, orderBy: { number: "asc" } }),
    db.currency.findMany({ orderBy: { code: "asc" } }),
    db.contractTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    db.paymentTerm.findMany({ where: { tenantId: user.tenantId, OR: [{ isActive: true }, { id: values.paymentTermId || "-" }] }, orderBy: { days: "asc" } }),
  ]);
  const users = new Map<string, string>();
  for (const m of members) users.set(m.user.id, `${m.user.name} (${m.role.name})`);
  return {
    values,
    companies: companies.map((c) => ({ value: c.id, label: c.name })),
    suppliers: suppliers.map((s) => ({ value: s.id, label: `${s.name} (${s.number})` })),
    types: types.map((t) => ({ value: t.id, label: t.name })),
    categories: cats.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })),
    users: [...users].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    departments: departments.map((d) => ({ value: d.id, label: d.name })),
    parents: parents.map((c) => ({ value: c.id, label: `${c.number} ${c.name}` })),
    currencies: currencies.map((c) => ({ value: c.code, label: c.code })),
    templates: templates.map((t) => ({ value: t.id, label: t.name, typeId: t.typeId })),
    clauses: values.id ? [] : (await getClauses(user.tenantId)).map((c) => ({ value: c.id, label: c.title })),
    paymentTerms: paymentTerms.map((t) => ({ value: t.id, label: t.name })),
    incoterms: [...INCOTERMS],
    isNew: !values.id,
  };
}
