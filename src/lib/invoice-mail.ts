import "server-only";
import { taxWord } from "@/lib/tax";
import { db } from "@/lib/db";
import { activeDeciders } from "@/lib/approvals";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { unitPrice } from "@/lib/catalog-shared";
import { creditWanted } from "@/lib/invoice-match";
import { checkOf, decidersOf, groupsOf, INVOICE_INCLUDE, poNumbers, type InvoiceRow } from "@/lib/invoices";
import { formatDate, formatMoney } from "@/lib/po";
import { tellTeams } from "@/lib/teams";
import type { InvoiceStatus } from "@/generated/prisma/client";

const load = (id: string) => db.invoice.findUniqueOrThrow({ where: { id }, include: INVOICE_INCLUDE });
const link = (id: string) => `${APP_URL}/invoices/${id}`;
const name = (i: InvoiceRow) => `invoice ${i.number} of ${i.supplier?.name}`;
const closing = (i: InvoiceRow) => `${i.company.name} invoices`;
const qty = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 4 });

// What is wrong with a line, in words. Also used in the email to the supplier.
export function whyText(c: NonNullable<ReturnType<typeof checkOf>>, currency: string) {
  const u = c.uom ?? "", out: string[] = [];
  if (c.issues.includes("EXTRA")) out.push("this is not on our order");
  if (c.issues.includes("PRICE")) out.push(`price ${unitPrice(c.price, currency)} instead of ${unitPrice(c.orderPrice!, currency)}`);
  if (c.issues.includes("QTY")) out.push(`${qty(c.qty)} ${u} invoiced, ${c.good !== null && c.good < c.ordered! ? `${qty(c.good)} ${u} arrived in good order` : `${qty(c.ordered!)} ${u} ordered`}${c.before ? `, ${qty(c.before)} ${u} already on earlier invoices` : ""}`.replace(/ +/g, " "));
  if (c.state === "WAIT") out.push("the goods are not here yet");
  return out.join("; ");
}

// Tells the next person after the status of an invoice changed.
export async function tell(id: string, moved: { from: InvoiceStatus; to: InvoiceStatus } | null) {
  if (!moved || moved.from === moved.to) return;
  if (moved.to === "DIFFERENCE") {
    const i = await load(id);
    await Promise.all([emailDifference(id), tellTeams(i.company.id, "invoice_difference", {
      title: "An invoice does not match the order", path: `/invoices/${id}`,
      facts: [["Invoice", i.number ?? "-"], ["Supplier", i.supplier?.name ?? "-"], ["Order", poNumbers(i).join(", ") || "-"]], amounts: [["Difference", formatMoney(i.difference, i.currencyCode)]],
    })]);
  }
  if (moved.to === "IN_APPROVAL") await emailInvoiceApprovers(id);
}

export async function emailDifference(id: string, comment?: { by: string; text: string }) {
  const i = await load(id);
  const lines = groupsOf(i.lines).flatMap((g) => { const c = checkOf(g.first); return c?.state === "DIFF" && !g.first.decision ? [`${g.first.description}: ${whyText(c, i.currencyCode)} (${formatMoney(c.tooMuch, i.currencyCode)})`] : []; });
  await Promise.all((await decidersOf(i)).map((u) => sendMail({
    to: u.email, subject: `Please decide: ${i.supplier?.name}, invoice ${i.number}, difference ${formatMoney(i.difference, i.currencyCode)}`,
    lines: [`Hello ${nameCase(u.name)},`, `The ${name(i)} for ${poNumbers(i).join(", ")} does not match the order.`, lines.slice(0, 15).join("\n"), ...(comment ? [`${nameCase(comment.by)} did not agree to accept it: ${comment.text}`] : []), "Please accept or reject each line. The invoice is not paid before that."],
    button: { label: "Open the invoice", url: link(id) }, closing: closing(i),
  })));
}

export async function emailInvoiceApprovers(id: string) {
  const i = await load(id);
  if (i.status !== "IN_APPROVAL") return;
  const { users } = await activeDeciders("INVOICE", id, i.createdById);
  const why = i.withoutPo ? "It has no purchase order, so please confirm that it is right." : "The buyer accepted a difference that is larger than a buyer may accept alone.";
  await Promise.all(users.map((u) => sendMail({
    to: u.email, subject: `Approval needed: ${i.supplier?.name}, invoice ${i.number}, ${formatMoney(i.total, i.currencyCode)}`,
    lines: [`Hello ${nameCase(u.name)},`, `The ${name(i)} waits for your approval: ${formatMoney(i.total, i.currencyCode)} with ${taxWord(i.company.countryCode)}${i.dueOn ? `, pay by ${formatDate(i.dueOn)}` : ""}.`, why],
    button: { label: "Open the invoice", url: link(id) }, closing: closing(i),
  })));
}

export async function emailInvoiceRejected(id: string, by: string, comment: string) {
  const i = await load(id), u = await db.user.findUnique({ where: { id: i.createdById } });
  if (u) await sendMail({ to: u.email, subject: `Not approved: ${i.supplier?.name}, invoice ${i.number}`, lines: [`Hello ${nameCase(u.name)},`, `${nameCase(by)} did not approve the ${name(i)}.`, `Comment: ${comment}`, "You can correct the invoice and send it again, or cancel it."], button: { label: "Open the invoice", url: link(id) }, closing: closing(i) });
}

// A cheaper invoice is paid as it is. The buyer puts the new price on the order.
export async function emailLowerPrice(id: string) {
  const i = await load(id), tasks = await db.poPriceTask.findMany({ where: { invoiceId: id, doneAt: null }, include: { po: { include: { buyer: true, lines: true } } } });
  for (const [, mine] of Map.groupBy(tasks, (t) => t.po.buyerId)) {
    const u = mine[0].po.buyer;
    await sendMail({
      to: u.email, subject: `Lower price: please update ${[...new Set(mine.map((t) => t.po.number))].join(", ")}`,
      lines: [`Hello ${nameCase(u.name)},`, `The ${name(i)} is cheaper than the order. It is paid as invoiced.`, mine.map((t) => `${t.po.number}, ${t.po.lines.find((l) => l.lineNo === t.poLineNo)?.description}: ${unitPrice(Number(t.newPrice), i.currencyCode)} instead of ${unitPrice(Number(t.oldPrice), i.currencyCode)}`).join("\n"), "Please lower the price on the order. It takes one click on the invoice."],
      button: { label: "Lower the price", url: link(id) }, closing: closing(i),
    });
  }
}

const supplierMail = async (supplierId: string) => {
  const s = await db.supplier.findUniqueOrThrow({ where: { id: supplierId }, include: { contacts: { orderBy: { isPrimary: "desc" } } } });
  return { to: s.email || s.contacts.find((c) => c.email)?.email || null, contact: s.contacts[0]?.name ?? null };
};
// Rejected lines: the supplier is asked for a credit note. Returns the address, or null when it could not be sent.
export async function emailCreditRequest(id: string, by: { name: string; email: string }, message: string | null) {
  const i = await load(id), { to, contact } = await supplierMail(i.supplierId!);
  if (!to) return null;
  const rejected = groupsOf(i.lines).filter((g) => g.first.decision === "REJECT").map((g) => ({ g, c: checkOf(g.first)! }));
  const total = rejected.reduce((a, x) => a + creditWanted(x.c), 0);
  const ok = await sendMail({
    to, subject: `Credit note needed: your invoice ${i.number}, our order ${poNumbers(i).join(", ")}`,
    lines: [
      `Dear ${contact ? nameCase(contact) : "Sir or Madam"},`, `We checked your invoice ${i.number}${i.invoiceDate ? ` of ${formatDate(i.invoiceDate)}` : ""} for our order ${poNumbers(i).join(", ")}. These lines do not match:`,
      rejected.map(({ g, c }) => `${g.first.description}: ${whyText(c, i.currencyCode) || "we cannot accept this line"}. Too much: ${formatMoney(creditWanted(c), i.currencyCode)}`).join("\n"),
      ...(message ? [message] : []), `Please send us a credit note for ${formatMoney(total, i.currencyCode)} without ${taxWord(i.company.countryCode)}. We pay the invoice when we have it.`, "If you see this differently, please reply to this email.",
    ],
    replyTo: by.email, fromName: `${nameCase(by.name)} (${i.company.name})`, closing: `${nameCase(by.name)}\n${i.company.name}`,
  });
  return ok ? to : null;
}

// Damaged or wrong goods: the buyer hears it at once.
export async function emailDamaged(receiptId: string) {
  const r = await db.goodsReceipt.findUniqueOrThrow({ where: { id: receiptId }, include: { lines: true, files: { select: { poLineNo: true } }, createdBy: true, company: true, po: { include: { buyer: true, supplier: true } } } });
  const bad = r.lines.filter((l) => Number(l.damaged) > 0), photos = r.files.filter((f) => f.poLineNo !== null).length;
  if (!bad.length || r.createdById === r.po.buyerId) return;
  await sendMail({
    to: r.po.buyer.email, subject: `Damaged or wrong goods: ${r.po.number} · ${r.po.supplier.name}`,
    lines: [`Hello ${nameCase(r.po.buyer.name)},`, `${nameCase(r.createdBy.name)} received ${r.po.number} on ${formatDate(r.receivedOn)}. Not everything is in good order:`, bad.map((l) => `${l.description}: ${qty(Number(l.damaged))} of ${qty(Number(l.quantity))} ${l.uom}${l.reason ? `, ${l.reason}` : ""}`).join("\n"), `Please talk to the supplier.${photos ? ` There ${photos === 1 ? "is a photo" : `are ${photos} photos`} with the receipt.` : ""}`],
    button: { label: "Open the receipt", url: `${APP_URL}/goods-receipt/${r.id}` }, closing: `${r.company.name} goods receipt`,
  });
}
