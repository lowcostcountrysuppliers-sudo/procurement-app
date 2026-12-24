import "server-only";
import { db } from "@/lib/db";
import { activeDeciders, latestRound } from "@/lib/approvals";
import { today } from "@/lib/dates";
import { APP_URL, emailEnabled, nameCase, sendMail } from "@/lib/email";
import { checkExpenses, EXPENSE_INCLUDE, toPay } from "@/lib/expenses";
import { longDate, plural, sum, waitingText } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { blockedTenantIds } from "@/lib/subscription";

const DAY = 86_400_000;
type Kind = "EXPENSE" | "EXPENSE_TRIP";

async function docInfo(kind: Kind, id: string) {
  if (kind === "EXPENSE") {
    const c = await db.expenseClaim.findUniqueOrThrow({ where: { id }, include: { user: true, company: true, expenses: { select: { warnings: true } } } });
    const n = c.expenses.reduce((a, e) => a + e.warnings.length, 0);
    return { ...c, amount: formatMoney(c.total, c.currencyCode), what: `expense claim ${c.number} "${c.title}"`, url: `${APP_URL}/expenses/claims/${id}`, button: "Open the claim", extra: `${plural(c.expenses.length, "expense")}${n ? `, ${plural(n, "warning")} to look at` : ", no warnings"}.`, closing: `${c.company.name} finance`, claim: c };
  }
  const t = await db.expenseTrip.findUniqueOrThrow({ where: { id }, include: { user: true, company: true } });
  return { ...t, amount: formatMoney(t.estimate, t.currencyCode), what: `trip ${t.number} "${t.title}"`, url: `${APP_URL}/expenses/trips/${id}`, button: "Open the trip", extra: `${longDate(t.startsOn)} to ${longDate(t.endsOn)}.${Number(t.advanceAsked) ? ` Money in advance: ${formatMoney(t.advanceAsked, t.currencyCode)}.` : ""}`, closing: `${t.company.name} finance`, claim: null };
}

export async function emailExpenseApprovers(kind: Kind, id: string, reminder = false) {
  const d = await docInfo(kind, id);
  if (d.status !== "IN_APPROVAL") return;
  const { users } = await activeDeciders(kind, id, d.userId);
  await Promise.all(users.map((u) => sendMail({
    to: u.email,
    subject: `${reminder ? "Reminder: approval needed" : "Approval needed"}: ${nameCase(d.user.name)} · ${d.amount} · ${d.number}`,
    lines: [`Hello ${nameCase(u.name)},`, `${nameCase(d.user.name)} ${reminder ? "is still waiting" : "asks"} for your approval of ${d.what}, ${d.amount} in total.`, d.extra],
    button: { label: d.button, url: d.url }, closing: d.closing,
  })));
}

export async function emailExpenseDecision(kind: Kind, id: string, outcome: "approved" | "rejected" | "sent back", by: string, comment: string | null) {
  const d = await docInfo(kind, id);
  const pay = d.claim ? toPay(d.claim) : 0;
  const next = outcome === "approved"
    ? kind === "EXPENSE_TRIP" ? "You can now book. Add the receipts to this trip when you are back." : d.claim?.dueOn ? `You get ${formatMoney(pay, d.currencyCode)} on ${longDate(d.claim.dueOn)}.` : Number(d.claim?.advance) > 0 ? "The money paid in advance covers it, so there is nothing more to pay." : "There is nothing to pay back, because nothing was paid with your own money."
    : outcome === "sent back" ? "Please correct it and send it again." : "It will not be paid.";
  await sendMail({
    to: d.user.email, subject: `${d.number} ${outcome}`,
    lines: [`Hello ${nameCase(d.user.name)},`, `${nameCase(by)} ${outcome === "approved" ? "approved" : outcome === "rejected" ? "rejected" : "sent back"} your ${d.what} (${d.amount}).`, ...(comment ? [`Comment: ${comment}`] : []), next],
    button: { label: d.button, url: d.url }, closing: d.closing,
  });
}

export async function emailPaid(claimIds: string[]) {
  const claims = await db.expenseClaim.findMany({ where: { id: { in: claimIds }, status: "PAID", paidOn: { not: null } }, include: { user: true, company: true } });
  for (const list of Map.groupBy(claims, (c) => c.userId).values()) {
    const c = list[0], total = formatMoney(sum(list.map(toPay)), c.currencyCode);
    await sendMail({
      to: c.user.email, subject: `Your expenses are paid: ${total}`,
      lines: [`Hello ${nameCase(c.user.name)},`, `We paid you ${total} on ${longDate(c.paidOn!)}. It can take a day or two until your bank shows it.`, list.map((x) => `${x.number} "${x.title}": ${formatMoney(toPay(x), x.currencyCode)}${Number(x.advance) ? ` (after ${formatMoney(x.advance, x.currencyCode)} paid in advance)` : ""}`).join("\n")],
      button: { label: "Open my expenses", url: `${APP_URL}/expenses` }, closing: `${c.company.name} finance`,
    });
  }
}

export async function emailAdvancePaid(tripId: string) {
  const t = await db.expenseTrip.findUniqueOrThrow({ where: { id: tripId }, include: { user: true, company: true } });
  if (!t.advancePaidOn) return;
  await sendMail({
    to: t.user.email, subject: `Money in advance paid: ${formatMoney(t.advanceAsked, t.currencyCode)} for ${t.number}`,
    lines: [`Hello ${nameCase(t.user.name)},`, `We paid you ${formatMoney(t.advanceAsked, t.currencyCode)} in advance for "${t.title}" on ${longDate(t.advancePaidOn)}.`, "Choose this trip on your receipts. The money is then deducted from your claim."],
    button: { label: "Open the trip", url: `${APP_URL}/expenses/trips/${t.id}` }, closing: `${t.company.name} finance`,
  });
}

// Once per day at most: the day is recorded before the email goes out.
async function due(kind: string, refId: string, everyDays: number, day: Date) {
  const last = await db.expenseReminder.findFirst({ where: { kind, refId }, orderBy: { sentOn: "desc" } });
  if (last && day.getTime() - last.sentOn.getTime() < everyDays * DAY) return false;
  try { await db.expenseReminder.create({ data: { kind, refId, sentOn: day } }); return true; } catch { return false; }
}

// Approvers who have not decided after n days, and people with receipts they never sent. Finance sets the days (0 = off).
export async function runExpenseReminders() {
  if (!emailEnabled()) return { sent: 0 };
  const day = today(), blocked = await blockedTenantIds();
  const all = await db.expenseSettings.findMany({ where: { company: { tenantId: { notIn: blocked }, tenant: { NOT: { modulesOff: { has: "expenses" } } } } }, include: { company: true } });
  let sent = 0;
  for (const s of all) {
    const { company, companyId } = s;
    if (s.approverRemind > 0) {
      const where = { companyId, status: "IN_APPROVAL" as const }, before = Date.now() - s.approverRemind * DAY;
      const docs = [
        ...(await db.expenseClaim.findMany({ where, select: { id: true } })).map((c) => ({ kind: "EXPENSE" as const, id: c.id })),
        ...(await db.expenseTrip.findMany({ where, select: { id: true } })).map((t) => ({ kind: "EXPENSE_TRIP" as const, id: t.id })),
      ];
      for (const d of docs) {
        // Counted from the moment the present step began.
        const tasks = await latestRound(d.kind, d.id);
        const since = Math.max(...tasks.map((t) => (t.decidedAt ?? t.createdAt).getTime()));
        if (since > before || !(await due("approver", d.id, s.approverRemind, day))) continue;
        await emailExpenseApprovers(d.kind, d.id, true);
        sent++;
      }
    }
    if (s.unsentRemind > 0) {
      const rows = await db.expense.findMany({ where: { companyId, user: { isActive: true }, OR: [{ claimId: null }, { claim: { status: "DRAFT" } }] }, include: { ...EXPENSE_INCLUDE, user: true } });
      for (const [userId, list] of Map.groupBy(rows, (r) => r.userId)) {
        const oldest = Math.min(...list.map((r) => r.createdAt.getTime()));
        if (oldest > Date.now() - s.unsentRemind * DAY || !(await due("unsent", userId, s.unsentRemind, day))) continue;
        const checks = await checkExpenses(list, s, company.currencyCode), own = list.filter((r) => r.paidWith === "OWN");
        const total = sum(own.map((r) => checks.get(r.id)?.total ?? 0));
        await sendMail({
          to: list[0].user.email, subject: `You have ${plural(list.length, "expense")} not sent yet`,
          lines: [`Hello ${nameCase(list[0].user.name)},`, `You added ${plural(list.length, "expense")} but did not send ${list.length === 1 ? "it" : "them"} for approval yet.`, ...(total > 0 ? [waitingText(s, formatMoney(total, company.currencyCode), day)] : [])],
          button: { label: "Open my expenses", url: `${APP_URL}/expenses` }, closing: `${company.name} finance`,
        });
        sent++;
      }
    }
  }
  return { sent };
}
