import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { valueInYear } from "@/lib/contracts";
import { toCompanyCurrency } from "@/lib/po";

// Annual value of active contracts by category, in the company currency.
export async function valueByCategory(user: CurrentUser, currency: string) {
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const rows = await db.contract.findMany({ where: { tenantId: user.tenantId, companyId: { in: companyIds }, status: "ACTIVE" }, include: { category: { select: { name: true } } } });
  const by = new Map<string, number>();
  for (const r of rows) {
    const v = Number(r.annualValue) || valueInYear(r, new Date().getUTCFullYear());
    const conv = v ? await toCompanyCurrency(v, r.currencyCode, currency) : 0;
    if (!conv) continue;
    const k = r.category?.name ?? "No category";
    by.set(k, (by.get(k) ?? 0) + conv);
  }
  return [...by].map(([label, value]) => ({ label, value }));
}
