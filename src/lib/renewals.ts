import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { noticeDeadline, valueInYear } from "@/lib/contracts";
import { toCompanyCurrency } from "@/lib/po";

export type RenewalItem = {
  id: string; number: string; name: string; supplier: string; owner: string; category: string | null;
  annualValue: number; currencyCode: string; valueCompany: number | null;
  endDate: Date; notice: Date | null; keyDate: Date; keyKind: "notice" | "end";
  autoRenew: boolean; decision: string | null; daysToKey: number; badge: Badge;
};
export type Badge = { label: string; cls: string; bar: string };

const DAY = 86_400_000;
const startOfDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export const DECISION_LABEL: Record<string, string> = { renew: "Renew", renegotiate: "Renegotiate", end: "Let it end" };

// Active contracts with an end date, with the date that matters next (last day to cancel, or the end date).
export async function renewalItems(user: CurrentUser, horizonDays = 365) {
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const company = await db.company.findFirst({ where: { id: { in: companyIds } }, select: { currencyCode: true } });
  const ccy = company?.currencyCode ?? "EUR";
  const rows = await db.contract.findMany({
    where: { tenantId: user.tenantId, companyId: { in: companyIds }, status: "ACTIVE", endDate: { not: null } },
    include: { supplier: { select: { name: true } }, owner: { select: { name: true } }, category: { select: { name: true } } },
  });
  const today = startOfDay(new Date());
  const values = rows.map((r) => Number(r.annualValue) || valueInYear(r, new Date().getUTCFullYear()));
  // A high-value contract: in the top quarter by annual value.
  const sorted = [...values].sort((a, b) => b - a);
  const highCut = sorted.length >= 4 ? sorted[Math.floor(sorted.length / 4) - 1] : Infinity;
  const items: RenewalItem[] = [];
  for (const [i, r] of rows.entries()) {
    const notice = r.noticeDays ? noticeDeadline(r) : null;
    const useNotice = !!notice && startOfDay(notice) >= today;
    const keyDate = useNotice ? notice! : r.endDate!;
    const daysToKey = Math.round((startOfDay(keyDate) - today) / DAY);
    if (daysToKey > horizonDays || daysToKey < -1) continue;
    const valueCompany = await toCompanyCurrency(values[i], r.currencyCode, ccy);
    items.push({
      id: r.id, number: r.number, name: r.name, supplier: r.supplier.name, owner: r.owner.name, category: r.category?.name ?? null,
      annualValue: values[i], currencyCode: r.currencyCode, valueCompany, endDate: r.endDate!, notice, keyDate, keyKind: useNotice ? "notice" : "end",
      autoRenew: r.autoRenew, decision: r.renewalDecision, daysToKey,
      badge: badgeFor({ daysToKey, decision: r.renewalDecision, high: values[i] >= highCut && values[i] > 0, autoRenew: r.autoRenew }),
    });
  }
  items.sort((a, b) => a.keyDate.getTime() - b.keyDate.getTime());
  return { items, currency: ccy };
}

function badgeFor(o: { daysToKey: number; decision: string | null; high: boolean; autoRenew: boolean }): Badge {
  if (o.decision) return { label: `Decided: ${DECISION_LABEL[o.decision] ?? o.decision}`, cls: "bg-green-50 text-green-700", bar: "bg-green-500" };
  if (o.daysToKey <= 14) return { label: o.high ? "High value at risk" : "Expiring soon", cls: "bg-orange-50 text-orange-700", bar: "bg-orange-500" };
  if (o.high) return { label: "High value", cls: "bg-emerald-50 text-emerald-700", bar: "bg-emerald-600" };
  if (o.daysToKey <= 90) return { label: "In review", cls: "bg-indigo-50 text-indigo-700", bar: "bg-indigo-500" };
  return { label: o.autoRenew ? "Auto-renews" : "Planned", cls: "bg-slate-100 text-slate-600", bar: "bg-slate-400" };
}

// "At risk": a decision is due within 30 days and nobody has decided yet.
export const atRisk = (items: RenewalItem[]) => items.filter((i) => !i.decision && i.daysToKey <= 30);

// Monday of the week containing `d`, shifted by `offset` weeks.
export function weekStart(offset = 0, d = new Date()) {
  const t = startOfDay(d);
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - dow * DAY + offset * 7 * DAY);
}
export const sameDay = (a: Date, b: Date) => startOfDay(a) === startOfDay(b);
