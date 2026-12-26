import "server-only";
import { db } from "@/lib/db";
import { APP_URL, emailEnabled, nameCase, sendMail } from "@/lib/email";
import { formatDate } from "@/lib/po";
import { receiptsOn } from "@/lib/receipts";
import { blockedTenantIds } from "@/lib/subscription";
import { tellTeams } from "@/lib/teams";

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
      status: { in: ["SENT", "ACKNOWLEDGED"] }, noMoreAt: null,
      tenantId: { notIn: await blockedTenantIds() }, tenant: { NOT: { modulesOff: { has: "purchase_orders" } } },
      company: { deliveryReminderDays: { gt: 0 } },
      lines: { some: { deliveredOn: null, dueDate: { gte: new Date(today - OVERDUE_LOOKBACK_DAYS * DAY), lte: new Date(today + 60 * DAY) } } },
    },
    select: {
      id: true, number: true, ackToken: true, companyId: true,
      tenant: { select: { modulesOff: true } }, company: { select: { name: true, deliveryReminderDays: true } },
      supplier: { select: { name: true, email: true, contacts: { select: { name: true, email: true }, orderBy: { isPrimary: "desc" }, take: 1 } } },
      buyer: { select: { name: true, email: true } },
      lines: { where: { dueDate: { not: null }, deliveredOn: null }, select: { lineNo: true, description: true, quantity: true, uom: true, dueDate: true }, orderBy: { lineNo: "asc" } },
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
      if (kind === "overdue") await tellTeams(po.companyId, "delivery_late", {
        title: "A delivery is late", path: `/purchase-orders/${po.id}`,
        facts: [["Order", po.number], ["Supplier", po.supplier.name], ["Due", `${formatDate(new Date(date))}, ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago`], ["Buyer", nameCase(po.buyer.name)]],
      });
      await emailReminder(po, kind, new Date(date), daysLeft, lines);
      sent++;
    }
  }
  return { sent };
}

type Po = {
  tenant: { modulesOff: string[] };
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
      overdue ? `If it has arrived, please enter it under ${receiptsOn(po.tenant) ? "Goods receipt" : "Deliveries on the PO"}. If not, please follow up with the supplier.` : to ? "The supplier also received a reminder." : "The supplier has no email address, so they were not reminded.",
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

// Contracts: owners are emailed 30 days before the last day to cancel (notice) and 60 days before the end date.
// After the end date, a contract that renews automatically gets one more year; others become Ended.
export async function runContractReminders(now = new Date()) {
  const mail = emailEnabled();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const list = await db.contract.findMany({
    where: { status: "ACTIVE", endDate: { not: null }, tenantId: { notIn: await blockedTenantIds() }, tenant: { NOT: { modulesOff: { has: "contracts" } } } },
    include: { owner: true, businessOwner: true, supplier: true, company: true, reminders: true },
  });
  let sent = 0;
  for (const c of list) {
    const end = c.endDate!.getTime();
    const to = [c.owner.email, ...(c.businessOwner ? [c.businessOwner.email] : [])];
    const lines = (extra: string[]) => [`Hello,`, ...extra, `Contract: ${c.number} "${c.name}" with ${c.supplier.name}.`];
    const teams = (title: string, when: [string, string]) => tellTeams(c.companyId, "contract_ending", { title, path: `/contracts/${c.id}`, facts: [["Contract", c.number], ["Supplier", c.supplier.name], when, ["Owner", nameCase(c.owner.name)]] });
    const once = async (kind: string, forDate: number) => {
      if (c.reminders.some((r) => r.kind === kind && r.forDate.getTime() === forDate)) return false;
      try { await db.contractReminder.create({ data: { contractId: c.id, kind, forDate: new Date(forDate) } }); return true; } catch { return false; }
    };
    if (end < today) {
      if (c.autoRenew) {
        const next = new Date(end); next.setUTCFullYear(next.getUTCFullYear() + 1);
        await db.contract.update({ where: { id: c.id }, data: { endDate: next, renewalDecision: null, renewalNote: null, renewalDecidedAt: null, renewalDecidedById: null } });
        await sendMail({ to, subject: `Contract ${c.number} renewed until ${formatDate(next)}`, lines: lines([`The contract renewed automatically for one more year, until ${formatDate(next)}.`]), button: { label: "Open the contract", url: `${APP_URL}/contracts/${c.id}` }, closing: `${c.company.name} purchasing` });
      } else {
        await db.contract.update({ where: { id: c.id }, data: { status: "ENDED" } });
        await sendMail({ to, subject: `Contract ${c.number} has ended`, lines: lines([`The contract ended on ${formatDate(c.endDate)}.`]), button: { label: "Open the contract", url: `${APP_URL}/contracts/${c.id}` }, closing: `${c.company.name} purchasing` });
      }
      sent++;
      continue;
    }
    if (!mail) continue;
    if (c.noticeDays) {
      const deadline = end - c.noticeDays * DAY;
      const left = Math.round((deadline - today) / DAY);
      if (left >= 0 && left <= 30 && (await once("notice", deadline))) {
        await teams("A contract needs a decision", ["Decide by", `${formatDate(new Date(deadline))}, then it ${c.autoRenew ? "renews" : "ends"} on ${formatDate(c.endDate)}`]);
        await sendMail({
          to, subject: `Decide by ${formatDate(new Date(deadline))}: contract ${c.number} ${c.autoRenew ? "renews" : "ends"} on ${formatDate(c.endDate)}`,
          lines: lines([`The last day to give notice is ${formatDate(new Date(deadline))} (${left} days left, ${c.noticeDays} days' notice).`, c.autoRenew ? "If nobody cancels by then, it renews automatically for one more year." : "Decide whether to renew, renegotiate or let it end.", "Please answer a few short questions on the renewal page."]),
          button: { label: "Open the renewal alert", url: `${APP_URL}/contracts/${c.id}/renewal` }, closing: `${c.company.name} purchasing`,
        });
        sent++;
      }
    }
    const left = Math.round((end - today) / DAY);
    if (left <= 60 && (await once("end", end))) {
      await teams(`A contract ${c.autoRenew ? "renews" : "ends"} soon`, [c.autoRenew ? "Renews on" : "Ends on", `${formatDate(c.endDate)}, in ${left} days`]);
      await sendMail({
        to, subject: `Contract ${c.number} ${c.autoRenew ? "renews" : "ends"} on ${formatDate(c.endDate)}`,
        lines: lines([`The contract ${c.autoRenew ? "renews automatically" : "ends"} in ${left} days, on ${formatDate(c.endDate)}.`]),
        button: { label: "Open the contract", url: `${APP_URL}/contracts/${c.id}` }, closing: `${c.company.name} purchasing`,
      });
      sent++;
    }
  }
  return { sent };
}
