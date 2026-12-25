import "server-only";
import { db } from "@/lib/db";
import { activeDeciders } from "@/lib/approvals";
import { APP_URL, emailEnabled, nameCase, sendMail } from "@/lib/email";
import { formatDate, formatMoney } from "@/lib/po";
import { tellTeams } from "@/lib/teams";

async function poInfo(id: string) {
  return db.purchaseOrder.findUniqueOrThrow({
    where: { id },
    select: {
      id: true, number: true, version: true, ackDueDate: true, netTotal: true, currencyCode: true, createdById: true, ackToken: true, companyId: true,
      company: { select: { name: true } }, supplier: { select: { name: true, email: true, contacts: { select: { name: true, email: true }, orderBy: { isPrimary: "desc" }, take: 1 } } },
      buyer: { select: { name: true, email: true } },
    },
  });
}

// Tells the people of the step that waits now that a PO needs them.
export async function emailApprovers(poId: string) {
  const po = await poInfo(poId);
  const { users } = await activeDeciders("PURCHASE_ORDER", poId, po.createdById);
  const creator = await db.user.findUnique({ where: { id: po.createdById }, select: { name: true } });
  await Promise.all([tellTeams(po.companyId, "approval", {
    title: "A purchase order waits for approval", path: `/purchase-orders/${po.id}`,
    facts: [["Order", po.number], ["Supplier", po.supplier.name], ["From", creator ? nameCase(creator.name) : "A buyer"], ["Waiting for", users.map((u) => nameCase(u.name)).join(", ") || "Nobody yet"]],
    amounts: [["Amount", `${formatMoney(po.netTotal, po.currencyCode)} net`]],
  }), ...users.map((u) => sendMail({
    to: u.email,
    subject: `Approval needed: ${po.number} · ${formatMoney(po.netTotal, po.currencyCode)} · ${po.supplier.name}`,
    lines: [
      `Hello ${nameCase(u.name)},`,
      `${creator?.name ? nameCase(creator.name) : "A buyer"} asks for your approval of purchase order ${po.number} to ${po.supplier.name}, ${formatMoney(po.netTotal, po.currencyCode)} net.`,
      "Open it to approve or reject.",
    ],
    button: { label: "Open the purchase order", url: `${APP_URL}/purchase-orders/${po.id}` },
    closing: `${po.company.name} purchasing`,
  }))]);
}

// Tells the PO's creator the final decision.
export async function emailDecision(poId: string, approved: boolean, decidedBy: string, reason: string | null) {
  const po = await poInfo(poId);
  const creator = await db.user.findUnique({ where: { id: po.createdById }, select: { name: true, email: true } });
  if (!creator) return;
  const teams = tellTeams(po.companyId, "decided", {
    title: `A purchase order is ${approved ? "approved" : "rejected"}`, path: `/purchase-orders/${po.id}`,
    facts: [["Order", po.number], ["Supplier", po.supplier.name], [approved ? "Last approver" : "Rejected by", nameCase(decidedBy)], ["Buyer", nameCase(creator.name)]],
    amounts: [["Amount", `${formatMoney(po.netTotal, po.currencyCode)} net`]],
  });
  await sendMail({
    to: creator.email,
    subject: `${po.number} ${approved ? "approved" : "rejected"}`,
    lines: approved
      ? [`Hello ${nameCase(creator.name)},`, `Purchase order ${po.number} to ${po.supplier.name} (${formatMoney(po.netTotal, po.currencyCode)} net) is fully approved. You can now send it to the supplier.`]
      : [`Hello ${nameCase(creator.name)},`, `${nameCase(decidedBy)} rejected purchase order ${po.number} to ${po.supplier.name}.`, `Reason: ${reason ?? "-"}`, "You can edit it and submit it again."],
    button: { label: "Open the purchase order", url: `${APP_URL}/purchase-orders/${po.id}` },
    closing: `${po.company.name} purchasing`,
  });
  await teams;
}

// Emails the sent PO to the supplier with the link where they view, print and confirm it.
// A copy goes to the buyer; replies go to the buyer. Returns the address used, or null.
export async function emailSupplier(poId: string, sender: { name: string; email: string }) {
  const po = await poInfo(poId);
  const to = po.supplier.email || po.supplier.contacts[0]?.email;
  if (!to || !po.ackToken || !emailEnabled()) return null;
  const ok = await sendMail({
    to,
    subject: `Purchase order ${po.number} (version ${po.version}) from ${po.company.name}`,
    lines: [
      `Dear ${po.supplier.contacts[0]?.name ? nameCase(po.supplier.contacts[0].name) : "Sir or Madam"},`,
      `Please find our purchase order ${po.number}${po.version > 1 ? ` (version ${po.version})` : ""} using the button below. No login is needed. You can view it, print or save it as PDF, download the attachments, and confirm the order on the same page.${po.ackDueDate ? ` Please confirm by ${formatDate(po.ackDueDate)}.` : ""}`,
      "Thank you.",
      `Kind regards,\n${nameCase(sender.name)}\n${po.company.name}`,
    ],
    button: { label: "View and confirm the order", url: `${APP_URL}/ack/${po.ackToken}` },
    replyTo: sender.email,
    closing: false,
    fromName: `${nameCase(sender.name)} (${po.company.name})`,
  });
  if (ok && sender.email.toLowerCase() !== to.toLowerCase()) {
    await sendMail({
      to: sender.email,
      subject: `Copy: ${po.number} sent to ${po.supplier.name}`,
      lines: [`We emailed purchase order ${po.number} to ${to}. This is the link the supplier received:`],
      button: { label: "Supplier's link", url: `${APP_URL}/ack/${po.ackToken}` },
    });
  }
  return ok ? to : null;
}

// Tells the buyer that the supplier confirmed the order.
export async function emailAcknowledged(poId: string, by: string, note: string | null) {
  const po = await poInfo(poId);
  await sendMail({
    to: po.buyer.email,
    subject: `${po.supplier.name} confirmed ${po.number}`,
    lines: [`Hello ${nameCase(po.buyer.name)},`, `${nameCase(by)} from ${po.supplier.name} confirmed purchase order ${po.number}.`, ...(note ? [`Their note: ${note}`] : [])],
    button: { label: "Open the purchase order", url: `${APP_URL}/purchase-orders/${po.id}` },
    closing: `${po.company.name} purchasing`,
  });
}
