import "server-only";
import { db } from "@/lib/db";

const DAY = 86_400_000;
export const today = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())); };

// Same day n months later, or the last day of that month (31 Jan + 1 month = 28 Feb).
export function addMonths(d: Date, n: number) {
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)));
}

// The platform owner's login emails come from the server's .env file, so no customer admin can grant this access.
export const platformEmails = () => (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
// Where the owner reads notices about customers and gets their replies; the login emails unless another address is set.
export const platformNotifyEmails = () => {
  const list = (process.env.PLATFORM_NOTIFY_EMAILS ?? "").split(",").map((e) => e.trim()).filter(Boolean);
  return list.length ? list : platformEmails();
};

type Sub = { suspendedAt: Date | null; trialEndsAt: Date | null; paidFrom: Date | null; paidUntil: Date | null };
export type SubState = "OWN" | "TRIAL" | "PAID" | "EXPIRED" | "LOCKED" | "SUSPENDED";

// A customer is locked this many days after the trial or paid period ended.
export const LOCK_AFTER_DAYS = 7;
export const lockDate = (end: Date) => new Date(end.getTime() + LOCK_AFTER_DAYS * DAY);

// Where the customer stands today, and how many days are left (null = no end date). End dates are inclusive.
export function subscriptionState(t: Sub, own = false, now = today()): { state: SubState; daysLeft: number | null; endsAt: Date | null } {
  const left = (d: Date) => Math.round((d.getTime() - now.getTime()) / DAY);
  if (own) return { state: "OWN", daysLeft: null, endsAt: null };
  if (t.suspendedAt) return { state: "SUSPENDED", daysLeft: null, endsAt: null };
  const hasPaid = !!(t.paidFrom || t.paidUntil);
  const paid = hasPaid && (!t.paidFrom || t.paidFrom <= now) && (!t.paidUntil || t.paidUntil >= now);
  const trial = !!t.trialEndsAt && t.trialEndsAt >= now;
  if (paid || trial) {
    // Trial and paid period that follow on from each other count as one, so nobody is warned about a gap that is not there.
    let endsAt = paid ? t.paidUntil : t.trialEndsAt;
    if (paid && endsAt && trial && t.trialEndsAt! > endsAt) endsAt = t.trialEndsAt;
    if (!paid && hasPaid && (!t.paidFrom || t.paidFrom.getTime() <= t.trialEndsAt!.getTime() + DAY) && (!t.paidUntil || t.paidUntil > t.trialEndsAt!)) endsAt = t.paidUntil;
    return { state: paid ? "PAID" : "TRIAL", daysLeft: endsAt ? left(endsAt) : null, endsAt };
  }
  const ended = [t.trialEndsAt, t.paidUntil].filter((d): d is Date => !!d && d < now).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const daysLeft = ended ? left(ended) : null;
  return { state: daysLeft !== null && daysLeft <= -LOCK_AFTER_DAYS ? "LOCKED" : "EXPIRED", daysLeft, endsAt: ended };
}

// Why nobody of this customer may use the app now, or null. The owner's own company is never locked,
// and nothing is locked while the server has no platform owner who could unlock it.
export async function accessBlock(t: Sub & { id: string }): Promise<"paused" | "locked" | null> {
  if (t.suspendedAt) return "paused";
  if (subscriptionState(t).state !== "LOCKED") return null;
  const owners = platformEmails();
  if (!owners.length || (await db.user.count({ where: { tenantId: t.id, email: { in: owners } } }))) return null;
  return "locked";
}

// Customers that get no automatic emails about their orders and contracts.
export async function blockedTenantIds() {
  const all = await db.tenant.findMany({ select: { id: true, suspendedAt: true, trialEndsAt: true, paidFrom: true, paidUntil: true } });
  const blocked = await Promise.all(all.map(async (t) => ((await accessBlock(t)) ? t.id : null)));
  return blocked.filter((id): id is string => !!id);
}

// A message when every paid seat is in use, otherwise null.
export async function seatError(t: { id: string; seats: number | null }) {
  if (t.seats === null) return null;
  const used = await db.user.count({ where: { tenantId: t.id, isActive: true } });
  return used >= t.seats ? `All ${t.seats} user seats are in use. Deactivate a user first, or contact us to add seats.` : null;
}
