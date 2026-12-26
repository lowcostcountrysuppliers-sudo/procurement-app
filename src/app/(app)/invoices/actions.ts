"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { activeDeciders, activeStep, cancelOpenTasks, decide, latestRound, startApproval } from "@/lib/approvals";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { partKey } from "@/lib/catalog-shared";
import { db } from "@/lib/db";
import { invoiceReader, readInvoice } from "@/lib/invoice-ai";
import { emailCreditRequest, emailDifference, emailInvoiceApprovers, emailInvoiceRejected, emailLowerPrice, tell } from "@/lib/invoice-mail";
import { amountAt, APPROVAL_CHOICES, cents, creditWanted, numberKey, type Decision } from "@/lib/invoice-match";
import { approvalSteps, canDecideLine, checkOf, doubleOf, groupsOf, INVOICE_INCLUDE, invoiceAccess, invoiceSettings, invoicesOn, invoiceWhere, log, markPaid, openInvoicesOf, recheck, rulesFor, type InvoiceRow } from "@/lib/invoices";
import { formatMoney, round2 } from "@/lib/po";
import { taxWord } from "@/lib/tax";
import { receiptFile } from "@/lib/receipt-file";
import { closeIfDone, reopenIfAuto } from "@/lib/receipts";
import { booksBlockChange, shownLink, syncBooks } from "@/lib/books-sync";
import { Prisma } from "@/generated/prisma/client";

const refresh = () => { for (const p of ["/invoices", "/purchase-orders", "/dashboard", "/approvals", "/goods-receipt"]) revalidatePath(p, "layout"); };
const go = (path: string, q: { msg?: string; error?: string } = {}): never => { refresh(); redirect(`${path}${Object.keys(q).length ? `${path.includes("?") ? "&" : "?"}${new URLSearchParams(q as Record<string, string>)}` : ""}`); };

async function start(books = true) {
  const user = await requireUser();
  if (!invoicesOn(user)) redirect("/dashboard");
  const access = await invoiceAccess(user);
  if (books) after(() => syncBooks(access.companyId)); // whatever this action changes, the accounting program follows
  return { user, access };
}
async function load(id: string) {
  const s = await start(), inv = await db.invoice.findFirst({ where: { AND: [{ id }, await invoiceWhere(s.user, s.access)] }, include: INVOICE_INCLUDE });
  if (!inv) return go("/invoices", { error: "Invoice not found." });
  if (inv.companyId !== s.access.companyId) after(() => syncBooks(inv.companyId));
  return { ...s, inv };
}
const poIdsOf = (i: InvoiceRow) => [...new Set(i.lines.flatMap((l) => l.poId ?? []))];
// Other invoices of these orders see the change, for example because a quantity is free again.
async function recheckOthers(poIds: string[], except: string) {
  for (const id of await openInvoicesOf(poIds)) if (id !== except) { const moved = await recheck(id); after(() => tell(id, moved)); }
}

// ---------- Finance: enter and check ----------

export async function typeByHand() {
  const { user, access } = await start();
  if (!access.finance) return go("/invoices", { error: "Only Finance adds invoices." });
  const inv = await db.invoice.create({ data: { tenantId: user.tenantId, companyId: access.companyId, currencyCode: access.company!.currencyCode, createdById: user.id } });
  go(`/invoices/${inv.id}`);
}

const text = (n: number) => z.string().trim().max(n).transform((v) => v || null).nullable();
const amount = z.union([z.literal("").transform(() => null), z.coerce.number().min(-1e12).max(1e12)]).nullable();
const date = z.string().transform((v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(`${v}T00:00:00Z`) : null));
const Draft = z.object({
  kind: z.enum(["INVOICE", "CREDIT_NOTE"]), supplierId: text(40), number: text(60), invoiceDate: date, dueOn: date, currencyCode: z.string().length(3), net: amount, vat: amount, total: amount,
  withoutPo: z.boolean(), approverId: text(40), creditForId: text(40), notDouble: z.boolean(), note: text(1000),
  lines: z.array(z.object({
    description: z.string().trim().max(500), itemNo: text(60), supplierPartNo: text(60), quantity: z.coerce.number().min(0).max(1e12), uom: text(10), lineTotal: z.coerce.number().min(-1e12).max(1e12),
    order: text(60), categoryId: text(40), glAccountId: text(40), costCentreId: text(40), departmentId: text(40), projectNo: text(60),
  })).max(500),
});

export type DraftState = { error?: string; saved?: number };
export async function saveInvoice(_: DraftState, fd: FormData): Promise<DraftState> {
  const { user, access, inv } = await load(String(fd.get("id") ?? "")), op = String(fd.get("op") ?? "save");
  if (!access.finance) return { error: "Only Finance changes invoices." };
  if (inv.status !== "DRAFT") return { error: "This invoice was already checked. Click \"Correct the invoice\" first." };
  let raw: unknown; try { raw = JSON.parse(String(fd.get("data") ?? "")); } catch { return { error: "The form could not be read. Please try again." }; }
  const parsed = Draft.safeParse(raw);
  if (!parsed.success) return { error: `Please check the numbers: ${parsed.error.issues[0].path.join(" ")} ${parsed.error.issues[0].message}` };
  const d = parsed.data, t = user.tenantId, companyId = inv.companyId, credit = d.kind === "CREDIT_NOTE";
  if (credit) d.withoutPo = false;
  const [supplier, currency, pos, cats, gls, ccs, deps, approver, creditFor] = await Promise.all([
    d.supplierId ? db.supplier.findFirst({ where: { id: d.supplierId, tenantId: t } }) : null, db.currency.findUnique({ where: { code: d.currencyCode } }),
    db.purchaseOrder.findMany({ where: { companyId, id: { in: d.lines.flatMap((l) => l.order?.split("|")[0] ?? []) }, sentAt: { not: null }, status: { not: "CANCELLED" } }, include: { lines: true } }),
    db.category.findMany({ where: { tenantId: t }, select: { id: true } }), db.glAccount.findMany({ where: { companyId }, select: { id: true } }), db.costCentre.findMany({ where: { companyId }, select: { id: true } }), db.department.findMany({ where: { companyId }, select: { id: true } }),
    d.approverId ? db.membership.findFirst({ where: { companyId, userId: d.approverId, user: { isActive: true }, role: { permissions: { has: "approval.decide" } } } }) : null,
    credit && d.creditForId ? db.invoice.findFirst({ where: { id: d.creditForId, companyId, kind: "INVOICE", supplierId: d.supplierId ?? "-" } }) : null,
  ]);
  if (!currency) return { error: "Choose a currency from the list." };
  if (d.supplierId && !supplier) return { error: "Choose a supplier from the list." };
  const has = (list: { id: string }[], id: string | null) => (id && list.some((x) => x.id === id) ? id : null);
  // Lines get the item and the codes of the order, so the search finds them.
  const lines = d.lines.filter((l) => l.description || l.lineTotal).map((l, i) => {
    const [poId, no] = !d.withoutPo && !credit && l.order ? l.order.split("|") : [], po = pos.find((p) => p.id === poId), pl = po?.lines.find((x) => x.lineNo === Number(no));
    const itemNo = pl?.itemNo ?? l.itemNo, supplierPartNo = pl?.supplierPartNo ?? l.supplierPartNo, description = l.description || pl?.description || "Item";
    return {
      lineNo: i + 1, poId: pl ? po!.id : null, poLineNo: pl?.lineNo ?? null, itemNo, supplierPartNo, description, quantity: l.quantity, uom: l.uom ?? pl?.uom ?? null, lineTotal: cents(l.lineTotal),
      itemKey: itemNo ? partKey(itemNo) : supplierPartNo ? `${d.supplierId ?? ""}:${partKey(supplierPartNo)}` : pl ? partKey(description).slice(0, 200) : null,
      categoryId: pl ? pl.categoryId : has(cats, l.categoryId), glAccountId: pl ? pl.glAccountId : has(gls, l.glAccountId), costCentreId: pl ? pl.costCentreId : has(ccs, l.costCentreId), departmentId: pl ? po!.departmentId : has(deps, l.departmentId), projectNo: pl ? pl.projectNo ?? po!.projectNo : l.projectNo,
    };
  });
  const net = d.net ?? (lines.length ? cents(lines.reduce((a, l) => a + l.lineTotal, 0)) : null), vat = d.vat, total = d.total ?? (net !== null && vat !== null ? cents(net + vat) : null);
  const data = {
    kind: d.kind, supplierId: supplier?.id ?? null, supplierName: supplier?.name ?? inv.supplierName, number: d.number, numberKey: d.number ? numberKey(d.number) || null : null, notDouble: d.notDouble, invoiceDate: d.invoiceDate, dueOn: credit ? null : d.dueOn,
    currencyCode: d.currencyCode, net, vat, total, withoutPo: d.withoutPo, approverId: approver?.userId ?? null, creditForId: creditFor?.id ?? null, note: d.note, unsure: [] as string[], ...(inv.reading === "READING" ? { reading: "NONE" as const } : {}),
  };
  await db.$transaction([db.invoiceLine.deleteMany({ where: { invoiceId: inv.id } }), db.invoice.update({ where: { id: inv.id }, data: { ...data, lines: { create: lines } } })]);
  revalidatePath("/invoices", "layout");
  if (op !== "check") return { saved: Date.now() };

  // Everything that must be right before the app compares.
  const s = await invoiceSettings(companyId), rules = await rulesFor(s, inv.company.currencyCode, d.currencyCode), m = (v: number) => formatMoney(v, d.currencyCode);
  const tax = taxWord(inv.company.countryCode);
  if (!supplier) return { error: "Choose the supplier." };
  if (!data.numberKey) return { error: `Enter the ${credit ? "credit note" : "invoice"} number.` };
  if (!d.invoiceDate) return { error: "Enter the date of the invoice." };
  if (d.invoiceDate.getTime() > Date.now() + 2 * 86_400_000) return { error: "The invoice date is in the future. Please check it." };
  if (!credit && !d.dueOn) return { error: "Enter the day to pay by." };
  if (net === null || vat === null || total === null || total <= 0) return { error: `Enter the amount without ${tax}, the ${tax} and the total.` };
  if (Math.abs(net + vat - total) > Math.max(rules.rounding, 0.02) + 1e-6) return { error: `${m(net)} and ${m(vat)} ${tax} are ${m(cents(net + vat))}, but the total says ${m(total)}. Please check the amounts.` };
  if (!lines.length && !credit) return { error: "Enter at least one line." };
  const sum = cents(lines.reduce((a, l) => a + l.lineTotal, 0));
  if (lines.length && Math.abs(sum - net) > Math.max(rules.rounding, 0.02) + 1e-6) return { error: `The lines add up to ${m(sum)}, but the invoice says ${m(net)} without ${tax}. Is a line missing, or is an amount wrong?` };
  const empty = lines.find((l) => !l.quantity);
  if (empty) return { error: `${empty.description}: enter the quantity.` };
  const double = await doubleOf({ ...inv, ...data });
  if (double) return { error: `Possible double: ${supplier.name} already has ${credit ? "credit note" : "invoice"} ${double.number}. Compare the two. If it is another one, tick "This is not a double".` };
  if (!d.withoutPo && !credit) {
    if (!lines.some((l) => l.poId)) return { error: "Connect the lines with the order, or choose \"Without an order\"." };
    const other = pos.find((p) => lines.some((l) => l.poId === p.id) && p.supplierId !== supplier.id), money = pos.find((p) => lines.some((l) => l.poId === p.id) && p.currencyCode !== d.currencyCode);
    if (other) return { error: `${other.number} belongs to another supplier. Choose an order of ${supplier.name}.` };
    if (money) return { error: `${money.number} is in ${money.currencyCode}, but the invoice is in ${d.currencyCode}. Please check the currency.` };
  }
  if (creditFor && creditFor.currencyCode !== d.currencyCode) return { error: `Invoice ${creditFor.number} is in ${creditFor.currencyCode}. The credit note must have the same currency.` };
  if (d.withoutPo && s.withoutPo !== "FINANCE" && !approver) return { error: "Choose the manager who confirms this invoice." };

  const now = new Date(), head = { checkedAt: now, difference: 0, approvedDiff: 0, readyAt: null };
  const claimed = await db.invoice.updateMany({ where: { id: inv.id, status: "DRAFT" }, data: { ...head, status: credit ? "READY" : d.withoutPo ? "IN_APPROVAL" : "DIFFERENCE", ...(credit ? { readyAt: now } : {}) } });
  if (!claimed.count) return { error: "Somebody else has just checked this invoice." };
  await log(user, { id: inv.id, number: d.number }, "checked");
  if (credit) {
    if (creditFor) { const moved = await recheck(creditFor.id); after(() => tell(creditFor.id, moved)); }
    return go(`/invoices/${inv.id}`, { msg: creditFor ? `Credit note ${d.number} is saved and belongs to invoice ${creditFor.number}.` : `Credit note ${d.number} is saved. It lowers the next payment.` });
  }
  if (d.withoutPo) {
    const chain = await approvalSteps(companyId, s.withoutPo, data.approverId);
    await db.$transaction((tx) => startApproval(tx, { tenantId: t, companyId, docType: "INVOICE", docId: inv.id }, chain));
    after(() => emailInvoiceApprovers(inv.id));
    return go(`/invoices/${inv.id}`, { msg: `Sent for approval: ${chain.map((c) => c.label).join(", then ")}.` });
  }
  const moved = await recheck(inv.id);
  after(async () => { await tell(inv.id, moved && { from: "DRAFT", to: moved.to }); await emailLowerPrice(inv.id); });
  return go(`/invoices/${inv.id}`, { msg: moved?.to === "READY" ? "Everything matches. The invoice is on the payment list." : moved?.to === "WAITING_GOODS" ? "The goods are not here yet. The app compares again when they arrive." : "The invoice does not match the order. The buyer gets an email and decides." });
}

// ---------- The buyer decides, line by line ----------

export async function decideLines(fd: FormData) {
  const { user, access, inv } = await load(String(fd.get("id") ?? "")), path = `/invoices/${inv.id}`;
  if (inv.kind !== "INVOICE" || inv.withoutPo || !["DIFFERENCE", "ON_HOLD", "WAITING_GOODS", "WAITING_CREDIT", "READY"].includes(inv.status)) return go(path, { error: "This invoice cannot be decided now." });
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500) || null, s = await invoiceSettings(inv.companyId), changes: { ids: string[]; decision: Decision | null; diff: number; wasReject: boolean }[] = [];
  let needsReason = false, rejects = false;
  for (const g of groupsOf(inv.lines)) {
    const raw = String(fd.get(`l_${g.first.id}`) ?? ""), check = checkOf(g.first);
    if (!check || !["ACCEPT", "REJECT", "HOLD", ""].includes(raw) || !canDecideLine(user, access, inv, g.first)) continue;
    // A line that matches is accepted without a decision.
    const decision = (raw === "ACCEPT" && check.state === "OK" ? null : raw || null) as Decision | null;
    if (decision === g.first.decision) continue;
    if (decision === "ACCEPT") needsReason = true;
    if (decision === "REJECT") rejects = true;
    changes.push({ ids: g.lines.map((l) => l.id), decision, diff: decision === "REJECT" ? creditWanted(check) : amountAt(check), wasReject: g.first.decision === "REJECT" });
  }
  if (!changes.length) return go(path, { error: "Choose Accept, Reject or Hold for a line first." });
  const blocked = await booksBlockChange(inv);
  if (blocked) return go(path, { error: blocked });
  if (needsReason && !reason) return go(path, { error: "Please write why you accept the difference. Finance sees it." });
  for (const c of changes) await db.invoiceLine.updateMany({ where: { id: { in: c.ids } }, data: { decision: c.decision, decidedDiff: c.decision ? c.diff : null, reason: c.decision ? reason : null, decidedById: c.decision ? user.id : null, decidedAt: c.decision ? new Date() : null } });
  // The company admin has no limit.
  if (access.admin && changes.some((c) => c.decision === "ACCEPT")) {
    const all = await db.invoiceLine.findMany({ where: { invoiceId: inv.id, decision: "ACCEPT" }, include: { invoice: { select: { id: true } } } });
    await db.invoice.update({ where: { id: inv.id }, data: { approvedDiff: groupsOf(all).reduce((a, g) => a + Number(g.first.decidedDiff ?? 0), 0) } });
  }
  if (reason) await db.invoiceComment.create({ data: { invoiceId: inv.id, userId: user.id, text: reason } });
  await log(user, inv, "decided", { accepted: changes.filter((c) => c.decision === "ACCEPT").length, rejected: changes.filter((c) => c.decision === "REJECT").length, held: changes.filter((c) => c.decision === "HOLD").length });
  const moved = await recheck(inv.id, { ready: true }), to = moved?.to;
  await recheckOthers(poIdsOf(inv), inv.id);
  let mail = "";
  if (rejects) {
    const sentTo = await emailCreditRequest(inv.id, { name: user.name, email: user.email }, reason);
    if (sentTo) await log(user, inv, "credit_requested", { to: sentTo });
    mail = sentTo ? ` ${inv.supplier!.name} was asked for a credit note (${sentTo}).` : ` The email to ${inv.supplier!.name} could not be sent (no address, or email is not set up). Please ask for the credit note yourself.`;
  }
  after(async () => { if (to === "IN_APPROVAL") await emailInvoiceApprovers(inv.id); });
  for (const p of poIdsOf(inv)) await closeIfDone(p);
  const steps = to === "IN_APPROVAL" ? (await latestRound("INVOICE", inv.id)).map((x) => x.label).join(", then ") : "";
  go(path, { msg: `Saved.${mail}${to === "READY" ? " The invoice can be paid now." : to === "IN_APPROVAL" ? ` The difference is more than ${formatMoney(s.buyerMax, inv.company.currencyCode)}, so ${steps} decides too.` : to === "WAITING_GOODS" ? " The app compares again when the goods arrive." : to === "ON_HOLD" ? " The invoice is on hold and is not paid." : to === "DIFFERENCE" ? " Some lines still need a decision." : ""}` });
}

// ---------- Everything else on the invoice page ----------

export async function invoiceAction(fd: FormData) {
  const { user, access, inv } = await load(String(fd.get("id") ?? "")), path = `/invoices/${inv.id}`, op = String(fd.get("op") ?? "");
  const fail = (error: string) => go(path, { error }), comment = String(fd.get("comment") ?? "").trim().slice(0, 1000) || null;
  switch (op) {
    case "comment": {
      const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0), stored = [];
      if (!comment && !files.length) return fail("Write a comment or choose a file.");
      if (files.length > 10) return fail("You can add up to 10 files at once.");
      for (const f of files) { const r = await receiptFile(f); if ("error" in r) return fail(r.error!); stored.push(r); }
      if (stored.length) await db.invoiceFile.createMany({ data: stored.map(({ fileName, mime, size, hash, data }) => ({ invoiceId: inv.id, fileName, mime, size, hash, data, uploadedById: user.id })) });
      if (comment) await db.invoiceComment.create({ data: { invoiceId: inv.id, userId: user.id, text: comment } });
      return go(path, { msg: "Added." });
    }
    // The file of an invoice that was typed by hand.
    case "attach": {
      if (!access.finance || inv.status !== "DRAFT") return fail("The file can only be added while Finance checks the invoice.");
      const f = fd.get("file");
      if (!(f instanceof File) || !f.size) return fail("Choose a file.");
      const r = await receiptFile(f);
      if ("error" in r) return fail(r.error!);
      const { fileName, mime, size, hash, data } = r;
      await db.$transaction([db.invoiceFile.deleteMany({ where: { invoiceId: inv.id, isMain: true } }), db.invoiceFile.create({ data: { invoiceId: inv.id, isMain: true, fileName, mime, size, hash, data, uploadedById: user.id } })]);
      return go(path, { msg: "The file is added." });
    }
    case "read": {
      if (!access.finance || inv.status !== "DRAFT") return fail("Only an unchecked invoice can be read again.");
      if (!invoiceReader() || !(await db.invoiceFile.count({ where: { invoiceId: inv.id, isMain: true } }))) return fail("There is no file to read, or reading is not set up.");
      await db.invoice.update({ where: { id: inv.id }, data: { reading: "READING" } });
      after(() => readInvoice(inv.id));
      return go(path);
    }
    case "delete": {
      if (!access.finance || inv.status !== "DRAFT" || inv.checkedAt) return fail("Only an invoice that was never checked can be deleted. Cancel it instead.");
      await db.invoice.delete({ where: { id: inv.id } });
      await log(user, inv, "deleted");
      return go("/invoices", { msg: "Deleted." });
    }
    case "correct":
    case "cancel": {
      if (!access.finance) return fail("Only Finance can do this.");
      if (inv.status === "PAID" || inv.status === "CANCELLED" || (op === "correct" && inv.status === "DRAFT")) return fail("This is not possible any more.");
      if (op === "cancel" && !comment) return fail("Please write why the invoice is cancelled.");
      if (inv.kind === "INVOICE" && op === "cancel" && (await db.invoice.count({ where: { creditForId: inv.id, status: "PAID" } }))) return fail("A credit note for this invoice was already used, so it cannot be cancelled.");
      const blocked = await booksBlockChange(inv);
      if (blocked) return fail(blocked);
      await cancelOpenTasks("INVOICE", inv.id);
      await db.$transaction([
        db.poPriceTask.deleteMany({ where: { invoiceId: inv.id, doneAt: null } }),
        db.invoiceLine.updateMany({ where: { invoiceId: inv.id }, data: { check: Prisma.DbNull, decision: null, decidedDiff: null, reason: null, decidedById: null, decidedAt: null, creditedQty: 0 } }),
        db.invoice.update({ where: { id: inv.id }, data: { status: op === "cancel" ? "CANCELLED" : "DRAFT", difference: 0, approvedDiff: 0, readyAt: null, booksError: null } }),
      ]);
      if (comment) await db.invoiceComment.create({ data: { invoiceId: inv.id, userId: user.id, text: comment } });
      await log(user, inv, op === "cancel" ? "cancelled" : "opened_again");
      if (inv.creditForId) await recheck(inv.creditForId, { ready: true });
      await recheckOthers(poIdsOf(inv), inv.id);
      return go(path, { msg: op === "cancel" ? "Cancelled. It is not paid and no longer counts for the order." : "You can correct the invoice now. Then check it again." });
    }
    case "approve":
    case "reject": {
      if (inv.status !== "IN_APPROVAL") return fail("This invoice is not waiting for approval.");
      if (op === "reject" && !comment) return fail("Please write why you do not approve it.");
      const r = await decide(user, "INVOICE", inv.id, inv.createdById, op === "approve", comment);
      if ("error" in r) return fail(r.error ?? "Not allowed.");
      if (comment) await db.invoiceComment.create({ data: { invoiceId: inv.id, userId: user.id, text: comment } });
      await log(user, inv, op === "approve" ? "approved" : "rejected", { step: r.label });
      if (r.outcome === "REJECTED") {
        if (inv.withoutPo) {
          await db.invoice.update({ where: { id: inv.id }, data: { status: "REJECTED" } });
          after(() => emailInvoiceRejected(inv.id, user.name, comment!));
          return go(path, { msg: "Not approved. Finance corrects or cancels the invoice." });
        }
        // Back to the buyer: the accepted lines need a new decision.
        await db.$transaction([
          db.invoiceLine.updateMany({ where: { invoiceId: inv.id, decision: "ACCEPT" }, data: { decision: null, decidedDiff: null, reason: null, decidedById: null, decidedAt: null } }),
          db.invoice.update({ where: { id: inv.id }, data: { status: "DIFFERENCE" } }),
        ]);
        await recheck(inv.id);
        after(() => emailDifference(inv.id, { by: user.name, text: comment! }));
        return go(path, { msg: "Not accepted. The buyer decides again." });
      }
      if (r.outcome === "WAITING") {
        const next = activeStep(await latestRound("INVOICE", inv.id));
        if (next[0] && next[0].stepNo !== r.stepNo) after(() => emailInvoiceApprovers(inv.id));
        return go(path, { msg: "Your approval is saved. The next person was told." });
      }
      if (inv.withoutPo) await db.invoice.update({ where: { id: inv.id }, data: { status: "READY", readyAt: new Date() } });
      else {
        const accepted = groupsOf(inv.lines).filter((g) => g.first.decision === "ACCEPT").reduce((a, g) => a + Number(g.first.decidedDiff ?? 0), 0);
        await db.invoice.update({ where: { id: inv.id }, data: { approvedDiff: cents(accepted) } });
        await recheck(inv.id);
      }
      return go(path, { msg: "Approved." });
    }
    case "remind": {
      if (!access.finance) return fail("Only Finance can do this.");
      if (inv.status === "IN_APPROVAL") { const { users } = await activeDeciders("INVOICE", inv.id, inv.createdById); after(() => emailInvoiceApprovers(inv.id)); return go(path, { msg: `Reminder sent to ${users.map((u) => u.name).join(", ")}.` }); }
      if (inv.status === "DIFFERENCE") { after(() => emailDifference(inv.id)); return go(path, { msg: "The buyer gets a reminder." }); }
      return fail("Nobody has to decide right now.");
    }
    case "unpay": {
      if (!access.finance || inv.status !== "PAID") return fail("Only Finance can take back a payment.");
      await db.invoice.update({ where: { id: inv.id }, data: { status: "READY", paidOn: null, paidById: null } });
      await log(user, inv, "payment_undone");
      for (const p of poIdsOf(inv)) await reopenIfAuto(p);
      return go(path, { msg: "The invoice is on the payment list again." });
    }
    // The invoice is cheaper: the buyer puts the new price on the order.
    case "lower_price": {
      const task = await db.poPriceTask.findFirst({ where: { id: String(fd.get("taskId") ?? ""), invoiceId: inv.id, doneAt: null }, include: { po: { include: { lines: true } } } });
      if (!task) return fail("This was already done.");
      const line = task.po.lines.find((l) => l.lineNo === task.poLineNo);
      if (task.po.buyerId !== user.id && !access.admin && !canDecideLine(user, access, inv, inv.lines.find((l) => l.poId === task.poId)!)) return fail("The buyer of the order lowers the price.");
      const price = Number(task.newPrice), lower = !!line && Number(line.unitPrice) > price;
      await db.$transaction(async (tx) => {
        await tx.poPriceTask.update({ where: { id: task.id }, data: { doneAt: new Date(), doneById: user.id } });
        if (!lower) return;
        const lines = task.po.lines.map((l) => (l.id === line.id ? { ...l, lineTotal: round2(Number(l.quantity) * price) } : l)), net = round2(lines.reduce((a, l) => a + Number(l.lineTotal), 0)), tax = round2(lines.reduce((a, l) => a + round2((Number(l.lineTotal) * Number(l.taxRate)) / 100), 0));
        await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { unitPrice: price, lineTotal: round2(Number(line.quantity) * price) } });
        await tx.purchaseOrder.update({ where: { id: task.poId }, data: { netTotal: net, taxTotal: tax, grossTotal: round2(net + tax) } });
      });
      if (lower) await audit({ tenantId: user.tenantId, userId: user.id, action: "po.price_lowered", entityType: "PurchaseOrder", entityId: task.poId, details: { number: task.po.number, line: task.poLineNo, from: Number(line.unitPrice), to: price, invoice: inv.number ?? "" } });
      await recheckOthers([task.poId], inv.id);
      await closeIfDone(task.poId);
      return go(path, { msg: lower ? `The price on ${task.po.number} is lower now.` : `${task.po.number} already has a lower price.` });
    }
  }
  return fail("Unknown action.");
}

// ---------- Payment and settings ----------

export async function payInvoices(fd: FormData) {
  const { user, access } = await start();
  if (!access.finance) return go("/invoices", { error: "Only Finance marks invoices as paid." });
  const ids = fd.getAll("ids").map(String).slice(0, 1000), on = new Date(`${String(fd.get("paidOn") ?? "")}T00:00:00Z`);
  if (Number.isNaN(on.getTime()) || on.getTime() > Date.now() + 86_400_000 || on.getUTCFullYear() < 2000) return go("/invoices/pay", { error: "Enter the day you paid. It cannot be in the future." });
  if (!ids.length) return go("/invoices/pay", { error: "Tick the invoices you paid." });
  let n = 0;
  for (const id of ids) if (await markPaid(id, access.companyId, on, user.id)) n++;
  go("/invoices/pay", n ? { msg: `${n === 1 ? "1 is" : `${n} are`} marked as paid.${n < ids.length ? ` ${ids.length - n} had changed in the meantime and were left out.` : ""}` } : { error: "These invoices had changed in the meantime. Please look again." });
}

// Send to the accounting program, try again, or look now what is paid.
export async function booksAction(fd: FormData) {
  const id = String(fd.get("booksId") ?? ""), back = fd.get("from") === "invoice" ? `/invoices/${id}` : "/invoices/pay";
  const { access } = await start(false);
  if (!access.finance) return go("/invoices", { error: "Only Finance can do this." });
  const name = (await shownLink(access.companyId))?.program ?? "the accounting program";
  if (id) {
    const inv = await db.invoice.findFirst({ where: { id, companyId: access.companyId, status: { in: ["READY", "PAID"] } } });
    if (!inv) return go(back, { error: `Only an invoice that is ready to pay can go to ${name}.` });
    // With an error on a bill that is already there, the app looks at it again; a bill that was deleted there is sent again.
    await db.invoice.update({ where: { id }, data: { booksAsked: true, booksError: null } });
  }
  const r = await syncBooks(access.companyId, { look: true, again: id || undefined });
  const inv = id ? await db.invoice.findUnique({ where: { id }, select: { booksId: true, booksError: true } }) : null;
  if (r.problem) return go(back, { error: r.problem });
  if (inv?.booksError) return go(back, { error: `Not sent to ${name}: ${inv.booksError}` });
  if (id) return go(back, { msg: inv?.booksId ? `The invoice is in ${name}.` : `The app sends it to ${name} in a few minutes.` });
  go(back, { msg: r.paid ? `${r.paid === 1 ? "1 invoice is" : `${r.paid} invoices are`} paid in ${name} and marked as paid here.` : `Looked in ${name}. Nothing new is paid.` });
}

export async function saveInvoiceSettings(fd: FormData) {
  const { user, access } = await start(), path = "/invoices/settings";
  if (!access.finance) return go("/invoices");
  const num = (k: string, max: number) => { const v = Number(String(fd.get(k) ?? "").trim().replace(",", ".")); return Number.isFinite(v) && v >= 0 && v <= max && String(fd.get(k) ?? "").trim() ? v : null; };
  const mode = (k: string) => APPROVAL_CHOICES.find((c) => c.key === fd.get(k))?.key;
  const v = { pricePct: num("pricePct", 100), priceMax: num("priceMax", 1e9), qtyPct: num("qtyPct", 100), rounding: num("rounding", 1e6), buyerMax: num("buyerMax", 1e12) }, aboveBuyer = mode("aboveBuyer"), withoutPo = mode("withoutPo");
  const { pricePct, priceMax, qtyPct, rounding, buyerMax } = v;
  if (pricePct === null || priceMax === null || qtyPct === null || rounding === null || buyerMax === null || !aboveBuyer || !withoutPo) return go(path, { error: "Please enter a number of 0 or more in every field." });
  await invoiceSettings(access.companyId);
  const data = { pricePct, priceMax, qtyPct, rounding, buyerMax, aboveBuyer, withoutPo, receiptGoods: fd.has("receiptGoods"), receiptServices: fd.has("receiptServices"), aiReading: fd.has("aiReading") };
  await db.invoiceSettings.update({ where: { companyId: access.companyId }, data });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "invoice.settings_changed", entityType: "Company", entityId: access.companyId, details: data });
  // Open invoices follow the new rules at once.
  const open = await db.invoice.findMany({ where: { companyId: access.companyId, kind: "INVOICE", withoutPo: false, status: { in: ["DIFFERENCE", "WAITING_GOODS"] } }, orderBy: { checkedAt: "asc" }, select: { id: true } });
  for (const { id } of open) { const moved = await recheck(id); after(() => tell(id, moved)); }
  go(path, { msg: open.length ? `Saved. ${open.length} open invoice${open.length === 1 ? " was" : "s were"} compared again.` : "Saved." });
}
