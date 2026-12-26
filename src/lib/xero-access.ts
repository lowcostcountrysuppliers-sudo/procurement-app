import "server-only";
import { getCurrentUser, hasPermission, type CurrentUser } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { xeroReady } from "@/lib/xero";

export const xeroOn = (u: CurrentUser) => hasPermission(u, "admin.settings") && moduleOn(u.tenant, "xero") && moduleOn(u.tenant, "invoices");
// Only a company admin of this company connects it.
export const adminCompanies = (u: CurrentUser) => [...new Map(u.memberships.filter((m) => m.role.permissions.includes("admin.settings")).map((m) => [m.companyId, m.company])).values()];
export async function mayConnectXero(companyId: string) {
  const user = await getCurrentUser();
  return user && xeroReady() && xeroOn(user) && adminCompanies(user).some((c) => c.id === companyId) ? user : null;
}
