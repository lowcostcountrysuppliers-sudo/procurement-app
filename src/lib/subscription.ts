import "server-only";
import { db } from "@/lib/db";

const DAY = 86_400_000;
export const today = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())); };

// Same day n months later, or the last day of that month (31 Jan + 1 month = 28 Feb).
export function addMonths(d: Date, n: number) {
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)));
}

type Sub = { suspendedAt: Date | null; trialEndsAt: Date | null; paidFrom: Date | null; paidUntil: Date | null };
export type SubState = "OWN" | "TRIAL" | "PAID" | "EXPIRED" | "SUSPENDED";

// Where the customer stands today, and how many days are left (null = no end date). End dates are inclusive.
export function subscriptionState(t: Sub, own = false, now = today()): { state: SubState; daysLeft: number | null; endsAt: Date | null } {
  const left = (d: Date) => Math.round((d.getTime() - now.getTime()) / DAY);
  if (own) return { state: "OWN", daysLeft: null, endsAt: null };
  const paid = (t.paidFrom || t.paidUntil) && (!t.paidFrom || t.paidFrom <= now) && (!t.paidUntil || t.paidUntil >= now);
  const endsAt = paid ? t.paidUntil : t.trialEndsAt && t.trialEndsAt >= now ? t.trialEndsAt : null;
  if (t.suspendedAt) return { state: "SUSPENDED", daysLeft: null, endsAt: null };
  if (paid) return { state: "PAID", daysLeft: endsAt ? left(endsAt) : null, endsAt };
  if (endsAt) return { state: "TRIAL", daysLeft: left(endsAt), endsAt };
  const ended = [t.trialEndsAt, t.paidUntil].filter((d): d is Date => !!d && d < now).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return { state: "EXPIRED", daysLeft: ended ? left(ended) : null, endsAt: ended };
}

// A message when every paid seat is in use, otherwise null.
export async function seatError(t: { id: string; seats: number | null }) {
  if (t.seats === null) return null;
  const used = await db.user.count({ where: { tenantId: t.id, isActive: true } });
  return used >= t.seats ? `All ${t.seats} user seats are in use. Deactivate a user first, or contact us to add seats.` : null;
}
