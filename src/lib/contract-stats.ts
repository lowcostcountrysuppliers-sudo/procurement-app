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

// Signed (active) contracts: count and value this year / next year; approved or out for signature: count and value. Company currency.
export async function contractValueSummary(user: CurrentUser, currency: string) {
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const rows = await db.contract.findMany({ where: { tenantId: user.tenantId, companyId: { in: companyIds }, status: { in: ["ACTIVE", "APPROVED", "SIGNING"] } }, select: { status: true, annualValue: true, totalValue: true, startDate: true, endDate: true, evergreen: true, currencyCode: true } });
  const y = new Date().getUTCFullYear();
  const out = { active: 0, thisYear: 0, nextYear: 0, activeTotal: 0, toSign: 0, toSignValue: 0, missingRate: false };
  for (const r of rows) {
    const conv = async (v: number) => { if (!v) return 0; const c = await toCompanyCurrency(v, r.currencyCode, currency); if (c === null) out.missingRate = true; return c ?? 0; };
    if (r.status === "ACTIVE") {
      out.active++;
      out.thisYear += await conv(valueInYear(r, y)); out.nextYear += await conv(valueInYear(r, y + 1));
      out.activeTotal += await conv(Number(r.totalValue) || Number(r.annualValue));
    } else { out.toSign++; out.toSignValue += await conv(Number(r.totalValue) || Number(r.annualValue)); }
  }
  return { ...out, year: y };
}
