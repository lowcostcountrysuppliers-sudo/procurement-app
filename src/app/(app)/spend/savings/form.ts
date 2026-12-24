import "server-only";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { spendCompanyIds } from "@/lib/spend";
import type { Values } from "./fields";

// The choices in the form of a saving. Only company admins choose who works on it.
export async function savingChoices(user: CurrentUser, keep: { ownerId?: string; supplierId?: string | null; categoryId?: string | null } = {}) {
  const tenantId = user.tenantId, name = { id: true, name: true } as const;
  const [owners, companies, suppliers, categories, currencies] = await Promise.all([
    hasPermission(user, "admin.settings") ? db.user.findMany({ where: { tenantId, OR: [{ id: keep.ownerId ?? user.id }, { isActive: true, memberships: { some: { role: { permissions: { has: "supplier.manage" } } } } }] }, select: name, orderBy: { name: "asc" } }) : null,
    db.company.findMany({ where: { id: { in: spendCompanyIds(user) } }, select: name, orderBy: { createdAt: "asc" } }),
    db.supplier.findMany({ where: { tenantId, OR: [{ id: keep.supplierId ?? "" }, { status: { in: ["ACTIVE", "DRAFT"] } }] }, select: name, orderBy: { name: "asc" } }),
    db.category.findMany({ where: { tenantId, OR: [{ id: keep.categoryId ?? "" }, { isActive: true }] }, select: name, orderBy: { name: "asc" } }),
    db.currency.findMany({ select: { code: true }, orderBy: { code: "asc" } }),
  ]);
  return { owners, companies, suppliers, categories, currencies: currencies.map((c) => c.code) };
}
export const NO_VALUES: Values = { title: "", type: "REDUCTION", ownerId: "", companyId: "", supplierId: "", categoryId: "", itemNo: "", currencyCode: "EUR", oldPrice: "", newPrice: "", yearlyQty: "", expected: "", achieved: "", startsOn: "", note: "" };
