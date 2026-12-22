import "server-only";
import { db } from "@/lib/db";
import { APP_URL, emailEnabled, nameCase, sendMail } from "@/lib/email";
import { formatDate } from "@/lib/po";

const DAY = 86_400_000;
const OVERDUE_LOOKBACK_DAYS = 30; // older late lines are not emailed about any more

// Daily job: for sent and confirmed POs, emails the buyer and the supplier
// N days before each delivery date (N per company, 0 = off) and once when it is overdue.
// Each (PO, kind, date) is recorded first, so a reminder is never sent twice.
export async function runDeliveryReminders(now = new Date()) {
  if (!emailEnabled()) return { sent: 0 };
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const pos = await db.purchaseOrder.findMany({
    where: {
      status: { in: ["SENT", "ACKNOWLEDGED"] },
      company: { deliveryReminderDays: { gt: 0 } },
      lines: { some: { dueDate: { gte: new Date(today - OVERDUE_LOOKBACK_DAYS * DAY), lte: new Date(today + 60 * DAY) } } },
    },
    select: {
      id: true, number: true, ackToken: true,
      company: { select: { name: true, deliveryReminderDays: true } },
      supplier: { select: { name: true, email: true, contacts: { select: { name: true, email: true }, orderBy: { isPrimary: "desc" }, take: 1 } } },
      buyer: { select: { name: true, email: true } },
      lines: { where: { dueDate: { not: null } }, select: { lineNo: true, description: true, quantity: true, uom: true, dueDate: true }, orderBy: { lineNo: "asc" } },
      reminders: { select: { kind: true, deliveryDate: true } },
    },
  });
  let sent = 0;
  for (const po of pos) {
    const byDate = new Map<number, typeof po.lines>();
    for (const l of po.lines) byDate.set(l.dueDate!.getTime(), [...(byDate.get(l.dueDate!.getTime()) ?? []), l]);
    for (const [date, lines] of byDate) {
      const daysLeft = Math.round((date - today) / DAY);
      const kind = daysLeft < 0 ? (daysLeft >= -OVERDUE_LOOKBACK_DAYS ? "overdue" : null) : daysLeft <= po.company.deliveryReminderDays ? "due_soon" : null;
      if (!kind || po.reminders.some((r) => r.kind === kind && r.deliveryDate.getTime() === date)) continue;
      try {
        await db.deliveryReminder.create({ data: { poId: po.id, kind, deliveryDate: new Date(date) } });
      } catch {
        continue; // already recorded by another run
      }
      await emailReminder(po, kind, new Date(date), daysLeft, lines);
      sent++;
    }
  }
  return { sent };
}

type Po = {
  id: string; number: string; ackToken: string | null; company: { name: string };
  supplier: { name: string; email: string | null; contacts: { name: string; email: string | null }[] }; buyer: { name: string; email: string };
};
type Line = { lineNo: number; description: string; quantity: unknown; uom: string };

async function emailReminder(po: Po, kind: string, date: Date, daysLeft: number, lines: Line[]) {
  const when = formatDate(date);
  const list = lines.map((l) => `Line ${l.lineNo}: ${l.description} (${Number(l.quantity)} ${l.uom})`).join("\n");
  const overdue = kind === "overdue";
  const timing = overdue ? `was due on ${when} (${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago)` : daysLeft === 0 ? `is due today (${when})` : `is due on ${when} (${daysLeft} day${daysLeft === 1 ? "" : "s"} left)`;
  const subject = overdue ? `Overdue delivery: ${po.number} · ${po.supplier.name}` : `Delivery reminder: ${po.number} due ${when}`;
  const to = po.supplier.email || po.supplier.contacts[0]?.email;
  await sendMail({
    to: po.buyer.email, subject,
    lines: [
      `Hello ${nameCase(po.buyer.name)},`,
      `Delivery of purchase order ${po.number} from ${po.supplier.name} ${timing}:`,
      list,
      overdue ? "If it has arrived, please close the PO. If not, please follow up with the supplier." : to ? "The supplier also received a reminder." : "The supplier has no email address, so they were not reminded.",
    ],
    button: { label: "Open the purchase order", url: `${APP_URL}/purchase-orders/${po.id}` },
    closing: `${po.company.name} purchasing`,
  });
  if (!to) return;
  await sendMail({
    to, subject: `${overdue ? "Overdue delivery" : "Delivery reminder"}: purchase order ${po.number} from ${po.company.name}`,
    lines: [
      `Dear ${po.supplier.contacts[0]?.name ? nameCase(po.supplier.contacts[0].name) : "Sir or Madam"},`,
      `This is a reminder that delivery of our purchase order ${po.number} ${timing}:`,
      list,
      overdue ? "Please let us know the new delivery date by replying to this email." : "If there is any delay, please let us know by replying to this email.",
    ],
    button: po.ackToken ? { label: "View the order", url: `${APP_URL}/ack/${po.ackToken}` } : undefined,
    replyTo: po.buyer.email,
    fromName: `${nameCase(po.buyer.name)} (${po.company.name})`,
    closing: `${nameCase(po.buyer.name)}\n${po.company.name}`,
  });
}
