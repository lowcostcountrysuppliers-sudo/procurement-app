import "server-only";
import { db } from "@/lib/db";
import { activeDeciders } from "@/lib/approvals";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { formatDate, formatMoney } from "@/lib/po";
import { buyersOf, requestGroups } from "@/lib/requests";

const info = (id: string) => db.purchaseRequest.findUniqueOrThrow({ where: { id }, include: { user: true, company: true, lines: true } });
const link = (id: string) => `${APP_URL}/catalog/requests/${id}`;
const amount = (r: { total: unknown; currencyCode: string }) => (r.total === null ? "" : `, ${formatMoney(r.total, r.currencyCode)} without tax`);
const products = (n: number) => `${n} product${n === 1 ? "" : "s"}`;

export async function emailRequestApprovers(id: string, reminder = false) {
  const r = await info(id);
  if (r.status !== "IN_APPROVAL") return;
  const { users } = await activeDeciders("PURCHASE_REQUEST", id, r.userId);
  await Promise.all(users.map((u) => sendMail({
    to: u.email, subject: `${reminder ? "Reminder: approval needed" : "Approval needed"}: ${nameCase(r.user.name)} · ${r.total === null ? "" : `${formatMoney(r.total, r.currencyCode)} · `}${r.number}`,
    lines: [`Hello ${nameCase(u.name)},`, `${nameCase(r.user.name)} ${reminder ? "is still waiting" : "asks"} for your approval to buy ${products(r.lines.length)}${amount(r)}: "${r.purpose}".`, r.lines.slice(0, 10).map((l) => `${Number(l.quantity)} ${l.unit} ${l.description} (${l.supplierName})`).join("\n") + (r.lines.length > 10 ? `\nand ${r.lines.length - 10} more` : ""), "After your approval the buyer orders it. You do not have to approve the purchase order again."],
    button: { label: "Open the request", url: link(id) }, closing: `${r.company.name} purchasing`,
  })));
}

export async function emailRequestDecision(id: string, outcome: "approved" | "rejected" | "sent back", by: string, comment: string | null) {
  const r = await info(id);
  await sendMail({
    to: r.user.email, subject: `${r.number} ${outcome}`,
    lines: [`Hello ${nameCase(r.user.name)},`, `${nameCase(by)} ${outcome === "sent back" ? "sent back" : outcome} your request ${r.number} "${r.purpose}"${amount(r)}.`, ...(comment ? [`Comment: ${comment}`] : []), outcome === "approved" ? "The buyer now orders it. You can follow it under My requests." : outcome === "sent back" ? "Please change it and send it again." : "It will not be ordered."],
    button: { label: "Open my request", url: link(id) }, closing: `${r.company.name} purchasing`,
  });
}

// One email per buyer, with all draft POs of the request for this person.
export async function emailDraftsReady(id: string, made: { id: string; number: string; net: number; buyerId: string }[]) {
  const r = await info(id), users = await db.user.findMany({ where: { id: { in: made.map((m) => m.buyerId) } } }), by = r.approvedById ? await db.user.findUnique({ where: { id: r.approvedById }, select: { name: true } }) : null;
  const pos = new Map((await db.purchaseOrder.findMany({ where: { id: { in: made.map((m) => m.id) } }, include: { supplier: true } })).map((p) => [p.id, p]));
  await Promise.all(users.map((u) => {
    const mine = made.filter((m) => m.buyerId === u.id);
    return sendMail({
      to: u.email, subject: `To order: ${r.number} from ${nameCase(r.user.name)}`,
      lines: [
        `Hello ${nameCase(u.name)},`, `${nameCase(r.user.name)} needs ${products(r.lines.length)} for "${r.purpose}"${r.neededBy ? `, by ${formatDate(r.neededBy)}` : ""}. ${by ? `${nameCase(by.name)} approved the request.` : "It is below the limit for small requests, so no manager was asked."}`,
        `The app made ${mine.length === 1 ? "a draft PO" : `${mine.length} draft POs`} for you:\n${mine.map((m) => `${m.number} ${pos.get(m.id)!.supplier.name}, ${formatMoney(m.net, pos.get(m.id)!.currencyCode)}`).join("\n")}`,
        by ? "Check them, click Submit and send them to the supplier. No second approval is needed, unless you raise the amount or your company's rules ask for a further approver." : "Check them, click Submit and send them to the supplier.",
      ],
      button: { label: mine.length === 1 ? "Open the draft PO" : "Open the request", url: mine.length === 1 ? `${APP_URL}/purchase-orders/${mine[0].id}` : link(id) }, closing: `${r.company.name} purchasing`,
    });
  }));
}

// The employee hears when an order of the request goes to the supplier.
export async function emailOrdered(poId: string) {
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { supplier: true, company: true, request: { include: { user: true, lines: true } } } });
  const r = po.request;
  if (!r || po.version > 1 || r.userId === po.buyerId) return;
  await sendMail({
    to: r.user.email, subject: `Ordered: ${r.number} at ${po.supplier.name}`,
    lines: [`Hello ${nameCase(r.user.name)},`, `Your products from ${po.supplier.name} for "${r.purpose}" are ordered${requestGroups(r).length > 1 ? ". The other suppliers of this request get their own orders" : ""}.`],
    button: { label: "Follow my request", url: link(r.id) }, closing: `${po.company.name} purchasing`,
  });
}

export async function emailQuestion(id: string) {
  const r = await info(id);
  await Promise.all((await buyersOf(r.companyId)).map((u) => sendMail({
    to: u.email, subject: `${nameCase(r.user.name)} asks: ${r.number}`,
    lines: [`Hello ${nameCase(u.name)},`, `${nameCase(r.user.name)} did not find this in the catalog:`, r.purpose, ...(r.neededBy ? [`Needed by ${formatDate(r.neededBy)}.`] : []), "Open it to answer. You can add the item to the catalog, so the employee can order it there."],
    button: { label: "Answer", url: link(id) }, closing: `${r.company.name} purchasing`,
  })));
}

export async function emailAnswer(id: string, by: string) {
  const r = await info(id);
  await sendMail({
    to: r.user.email, subject: `Answer to ${r.number}`,
    lines: [`Hello ${nameCase(r.user.name)},`, `${nameCase(by)} answered your question "${r.purpose.slice(0, 200)}":`, r.comment ?? ""],
    button: { label: "Open the answer", url: link(id) }, closing: `${r.company.name} purchasing`,
  });
}
