import "server-only";
import { db } from "@/lib/db";
import { APP_URL, emailEnabled, sendMail } from "@/lib/email";
import { formatDate } from "@/lib/po";
import { lockDate, platformEmails, platformNotifyEmails, subscriptionState } from "@/lib/subscription";

const WARN_DAYS = 7;

// Hourly job: emails the customer's admins and buyers, and the platform owner, 7 days before a trial
// or paid period ends, when it has ended, and when the company is locked.
// Each (customer, kind, end date) is recorded first, so an email is never sent twice.
export async function runSubscriptionNotices() {
  const owners = platformEmails();
  if (!emailEnabled() || !owners.length) return { sent: 0 };
  const notify = platformNotifyEmails();
  const tenants = await db.tenant.findMany({
    where: { suspendedAt: null, users: { none: { email: { in: owners } } } },
    include: { users: { where: { isActive: true, memberships: { some: { role: { key: { in: ["admin", "buyer"] } } } } }, select: { email: true } } },
  });
  let sent = 0;
  for (const t of tenants) {
    const { state, daysLeft, endsAt } = subscriptionState(t);
    if (!endsAt || daysLeft === null) continue;
    const kind = state === "LOCKED" ? "locked" : state === "EXPIRED" ? "ended" : daysLeft <= WARN_DAYS ? "ending" : null;
    if (!kind) continue;
    const { count } = await db.subscriptionNotice.createMany({ data: [{ tenantId: t.id, kind, forDate: endsAt }], skipDuplicates: true });
    if (!count) continue;

    const isTrial = !t.paidUntil || t.paidUntil.getTime() !== endsAt.getTime();
    const what = isTrial ? "free trial" : "subscription";
    const end = formatDate(endsAt), lock = formatDate(lockDate(endsAt));
    const status = { ending: `ends on ${end}`, ended: `ended on ${end}`, locked: `ended on ${end} and the account is now locked` }[kind];
    const next = {
      ending: `If it is not continued, the account is locked on ${lock}.`,
      ended: `You can keep working until the account is locked on ${lock}.`,
      locked: "Nobody can sign in until it is continued. All data is kept.",
    }[kind];
    // One email per person, so colleagues' addresses are not shown to each other.
    for (const u of t.users) {
      await sendMail({
        to: u.email, subject: `Your ${what} ${kind === "locked" ? "has ended: account locked" : status}`,
        lines: ["Hello,", `The ${what} of ${t.name} ${status}.`, next, "To continue, please reply to this email."],
        button: kind === "locked" ? undefined : { label: "Open the app", url: APP_URL }, replyTo: notify[0],
      });
    }
    await sendMail({
      to: notify, subject: `${t.name}: ${what} ${kind === "locked" ? "ended, now locked" : status}`,
      lines: [
        "Hello,", `The ${what} of your customer ${t.name} ${status}.`,
        kind === "locked" ? "To open it again, extend the trial or enter a new paid period." : `Without an extension or a new paid period, it is locked on ${lock}.`,
        t.users.length ? `Also emailed: ${t.users.map((u) => u.email).join(", ")}.` : "The customer has no active admin or buyer to email.",
      ],
      button: { label: "Open this customer", url: `${APP_URL}/platform/${t.id}` },
    });
    sent++;
  }
  return { sent };
}
