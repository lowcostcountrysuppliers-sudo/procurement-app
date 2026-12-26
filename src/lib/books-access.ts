import "server-only";
import { getCurrentUser, hasPermission, type CurrentUser } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { quickbooksReady } from "@/lib/quickbooks";
import { xeroReady } from "@/lib/xero";

type Key = "xero" | "quickbooks";
export const booksOn = (u: CurrentUser, key: Key) => hasPermission(u, "admin.settings") && moduleOn(u.tenant, key) && (moduleOn(u.tenant, "invoices") || moduleOn(u.tenant, "expenses"));
// Only a company admin of this company connects it.
export const adminCompanies = (u: CurrentUser) => [...new Map(u.memberships.filter((m) => m.role.permissions.includes("admin.settings")).map((m) => [m.companyId, m.company])).values()];
export async function mayConnect(companyId: string, key: Key) {
  const user = await getCurrentUser(), ready = key === "xero" ? xeroReady() : quickbooksReady();
  return user && ready && booksOn(user, key) && adminCompanies(user).some((c) => c.id === companyId) ? user : null;
}
