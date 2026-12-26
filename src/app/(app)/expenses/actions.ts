"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BooksError } from "@/lib/books";
import { booksBlockChange, shownLink, syncBooks, takeClaimBack } from "@/lib/books-sync";
import { activeStep, buildChain, cancelOpenTasks, decide, latestRound, startApproval } from "@/lib/approvals";
import { today } from "@/lib/dates";
import { canSeeDoc, canSend, checkExpenses, EXPENSE_INCLUDE, finishApproval, needsTripApproval, nextNumber, openAdvances, requireExpenses, sendClaim, toPay } from "@/lib/expenses";
import { emailAdvancePaid, emailExpenseApprovers, emailExpenseDecision, emailPaid } from "@/lib/expense-mail";
import { cents, longDate, plural, readVat, sum } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { CURRENCIES } from "@/lib/reference-data";
import { qbListsOf, readQbLists } from "@/lib/quickbooks";
import { readReceipt, startReading } from "@/lib/receipt-ai";
import { receiptFile, turnReceipt } from "@/lib/receipt-file";
import { listsOf, readLists } from "@/lib/xero";

const text = (fd: FormData, k: string, max = 500) => String(fd.get(k) ?? "").trim().slice(0, max) || null;
const number = (fd: FormData, k: string) => { const v = String(fd.get(k) ?? "").trim().replace(",", "."); return v === "" ? null : Number(v); };
const day = (v: string | null) => { const d = v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null; return d && !Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 2000 && d.getUTCFullYear() < 2100 ? d : null; };
const go = (path: string, m: { msg?: string; error?: string }): never => redirect(`${path}?${new URLSearchParams(m as Record<string, string>)}`);
const refresh = () => { revalidatePath("/expenses", "layout"); revalidatePath("/dashboard"); revalidatePath("/approvals"); };

// ---------- One expense ----------

export type FormState = { error?: string };
// The owner may change an expense until it is sent, and again after the claim came back.
const EDITABLE = [{ claimId: null }, { claim: { status: "DRAFT" as const } }];

export async function saveExpense(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, access, company, settings } = await requireExpenses();
  const id = text(fd, "id"), companyId = access.companyId;
  const old = id ? await db.expense.findFirst({ where: { id, userId: user.id, OR: EDITABLE }, include: { file: true } }) : null;
  if (id && !old) return { error: "This expense was already sent and cannot be changed." };
  const type = await db.expenseType.findFirst({ where: { id: text(fd, "typeId") ?? "", companyId, OR: [{ isActive: true }, { id: old?.typeId ?? "" }] } });
  if (!type) return { error: "Choose a type." };
  const spentOn = day(text(fd, "spentOn"));
  if (!spentOn) return { error: "Enter the date." };
  if (spentOn.getTime() > today().getTime() + 86_400_000) return { error: "The date is in the future." };
  const [tripId, costCentreId] = [text(fd, "tripId"), text(fd, "costCentreId")];
  if (tripId && !(await db.expenseTrip.count({ where: { id: tripId, userId: user.id, status: { notIn: ["CANCELLED", "REJECTED"] } } }))) return { error: "Choose one of your own trips." };
  if (costCentreId && !(await db.costCentre.count({ where: { id: costCentreId, companyId } }))) return { error: "Cost centre not found." };
  const base = { typeId: type.id, spentOn, note: text(fd, "note"), reason: text(fd, "reason"), guests: type.needsGuests ? text(fd, "guests") : null, projectNo: text(fd, "projectNo", 60), tripId, costCentreId, unsure: [] as string[] };

  let data;
  if (type.isDistance) {
    const distance = number(fd, "distance"), fromPlace = text(fd, "fromPlace", 150), toPlace = text(fd, "toPlace", 150);
    if (!fromPlace || !toPlace) return { error: "Enter from where to where you drove." };
    if (!distance || !(distance > 0) || distance > 20_000) return { error: `Enter how many ${settings.distanceUnit === "mile" ? "miles" : "km"} you drove.` };
    if (!base.note) return { error: "Write why you drove, e.g. the customer you visited." };
    const rate = Number(settings.distanceRate);
    if (!(rate > 0)) return { error: "Finance has not set the rate for your own car yet." };
    data = { ...base, merchant: null, fromPlace, toPlace, distance: Math.round(distance * 10) / 10, distanceRate: rate, distanceUnit: settings.distanceUnit, amount: cents(Math.round(distance * 10) / 10 * rate), currencyCode: company.currencyCode, privateAmount: 0, vat: [], units: 1, paidWith: "OWN" as const };
  } else {
    const merchant = text(fd, "merchant", 150), amount = number(fd, "amount"), privateAmount = number(fd, "privateAmount") ?? 0, currencyCode = String(fd.get("currencyCode") ?? "");
    if (!merchant) return { error: "Enter the shop or company." };
    if (amount === null || !(amount > 0) || amount > 1e9) return { error: "Enter the amount on the receipt." };
    if (!CURRENCIES.some((c) => c.code === currencyCode)) return { error: "Choose a currency." };
    if (!(privateAmount >= 0) || privateAmount >= amount) return { error: "The private part must be smaller than the amount." };
    let vatRaw: unknown = [];
    try { vatRaw = JSON.parse(String(fd.get("vat") ?? "[]")); } catch { /* checked below */ }
    const codes = await db.taxCode.findMany({ where: { companyId }, select: { id: true, ratePercent: true } });
    const vat = readVat(vatRaw).filter((v) => v.amount !== 0).slice(0, 10).map((v) => {
      const code = codes.find((c) => c.id === v.taxCodeId);
      return { rate: code ? Number(code.ratePercent) : v.rate, amount: cents(v.amount), taxCodeId: code?.id ?? null };
    });
    if (vat.some((v) => v.amount < 0 || v.rate < 0 || v.rate >= 100)) return { error: "Check the VAT amounts." };
    if (sum(vat.map((v) => v.amount)) >= amount) return { error: "The VAT must be smaller than the amount." };
    const paidWith = z.enum(settings.companyCards ? ["OWN", "CARD", "COMPANY"] : ["OWN", "COMPANY"]).catch("OWN").parse(fd.get("paidWith"));
    const units = type.limitPer === "NIGHT" || type.limitPer === "PERSON" ? Math.round(number(fd, "units") ?? 1) : 1;
    if (!(units >= 1) || units > 1000) return { error: type.limitPer === "NIGHT" ? "Enter how many nights." : "Enter how many persons." };
    if (type.needsGuests && !base.guests) return { error: "Write who was there and why, e.g. \"Ann Lee and Tom Fox (Acme), new contract\"." };
    data = { ...base, merchant, amount: cents(amount), currencyCode, privateAmount: cents(privateAmount), vat, paidWith, units, fromPlace: null, toPlace: null, distance: null, distanceRate: null, distanceUnit: null };
  }
  const upload = fd.get("receipt");
  const file = upload instanceof File && upload.size > 0 ? await receiptFile(upload) : null;
  if (file && "error" in file) return file;

  const saved = await db.$transaction(async (tx) => {
    // Saving by hand wins over a reading that is still running.
    const e = old
      ? await tx.expense.update({ where: { id: old.id }, data: { ...data, ...(old.reading === "READING" ? { reading: "NONE" } : {}) } })
      : await tx.expense.create({ data: { ...data, tenantId: user.tenantId, companyId, userId: user.id } });
    if (file) await tx.expenseFile.upsert({ where: { expenseId: e.id }, create: { ...file, expenseId: e.id }, update: file });
    return e;
  });
  refresh();
  if (old?.claimId) redirect(`/expenses/claims/${old.claimId}?msg=Saved.`);
  if (fd.get("next") === "1") {
    const rest = await db.expense.findMany({ where: { userId: user.id, companyId, claimId: null, id: { not: saved.id } }, include: EXPENSE_INCLUDE, orderBy: { createdAt: "desc" } });
    const checks = await checkExpenses(rest, settings, company.currencyCode), next = rest.find((r) => r.reading !== "READING" && !canSend(checks.get(r.id)));
    if (next) redirect(`/expenses/${next.id}?msg=${encodeURIComponent("Saved. This is the next one to check.")}`);
  }
  return go("/expenses", { msg: "Saved." });
}

export async function expenseAction(fd: FormData) {
  const { user, access } = await requireExpenses();
  const id = String(fd.get("id") ?? ""), op = String(fd.get("op") ?? "");
  const e = await db.expense.findFirst({ where: { id, userId: user.id, OR: EDITABLE }, include: { file: { select: { expenseId: true } } } });
  if (!e) return go("/expenses", { error: "This expense was already sent and cannot be changed." });
  const home = e.claimId ? `/expenses/claims/${e.claimId}` : "/expenses";
  if (op === "delete") {
    await db.expense.delete({ where: { id } });
    refresh();
    return go(home, { msg: "Expense deleted." });
  }
  if (op === "take_out" && e.claimId) {
    await db.expense.update({ where: { id }, data: { claimId: null, companyAmount: null, companyVat: null, overLimit: null, warnings: [] } });
    refresh();
    return go(home, { msg: "Taken out of the claim. You find it on My expenses." });
  }
  if (op === "remove_receipt") {
    await db.expenseFile.deleteMany({ where: { expenseId: id } });
    await db.expense.update({ where: { id }, data: { reading: "NONE", unsure: [] } });
    refresh();
    return go(`/expenses/${id}`, { msg: "Receipt removed." });
  }
  if (op === "turn" && e.file) {
    const file = await db.expenseFile.findUnique({ where: { expenseId: id } }), turned = file && (await turnReceipt(file, 90, true));
    if (!turned) return go(`/expenses/${id}`, { error: "This file cannot be turned." });
    await db.expenseFile.update({ where: { expenseId: id }, data: turned });
    return refresh(); // no redirect, so what the person typed stays
  }
  if (op === "read_again" && e.file && !e.claimId && (await startReading(access.companyId))) {
    await db.expense.update({ where: { id }, data: { reading: "READING" } });
    after(() => readReceipt(id));
    refresh();
    return go("/expenses", { msg: "The receipt is read again. This takes a few seconds." });
  }
  return go(`/expenses/${id}`, { error: "This is not possible now." });
}

export async function sendExpenses(fd: FormData) {
  const { user, access } = await requireExpenses();
  const claimId = text(fd, "claimId") ?? undefined;
  const r = await sendClaim(user, access, { ids: fd.getAll("ids").map(String), claimId, title: text(fd, "title", 120) ?? undefined });
  if ("error" in r) return go(claimId ? `/expenses/claims/${claimId}` : "/expenses", { error: r.error });
  if (!r.approved) after(() => emailExpenseApprovers("EXPENSE", r.claimId));
  else after(() => syncBooks(access.companyId));
  refresh();
  return go(`/expenses/claims/${r.claimId}`, { msg: r.msg });
}

// ---------- Claims ----------

export async function claimAction(fd: FormData) {
  const { user, access } = await requireExpenses();
  const id = String(fd.get("id") ?? ""), op = String(fd.get("op") ?? ""), path = `/expenses/claims/${id}`;
  const c = await db.expenseClaim.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!c || !(await canSeeDoc(user, access, "EXPENSE", c))) return go("/expenses", { error: "Claim not found." });
  const mine = c.userId === user.id, finance = access.finance && access.companyId === c.companyId;
  const comment = text(fd, "comment");
  const log = (action: string, details: Record<string, unknown> = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `expense.${action}`, entityType: "ExpenseClaim", entityId: id, details: { number: c.number, ...details } as never });
  const done = (msg: string) => { refresh(); return go(path, { msg }); };
  const fail = (error: string) => go(path, { error });

  switch (op) {
    case "approve":
    case "reject":
    case "send_back": {
      if (c.status !== "IN_APPROVAL") return fail("This claim is not waiting for approval.");
      if (op !== "approve" && !comment) return fail(op === "reject" ? "Please write why you reject it." : "Please write what has to be corrected.");
      const r = await decide(user, "EXPENSE", id, c.userId, op === "approve", comment);
      if ("error" in r) return fail(r.error === "You created this document, so someone else in this approval step must decide." ? "This is your own claim, so someone else must decide." : r.error ?? "Not allowed.");
      if (r.outcome === "REJECTED") {
        const back = op === "send_back";
        await db.expenseClaim.update({ where: { id }, data: { status: back ? "DRAFT" : "REJECTED", comment, advance: 0, advances: [] } });
        await log(back ? "sent_back" : "rejected", { comment });
        after(() => emailExpenseDecision("EXPENSE", id, back ? "sent back" : "rejected", user.name, comment));
        refresh();
        return go("/approvals", {});
      }
      await log("approved", { step: r.label });
      if (r.outcome === "WAITING") {
        const next = activeStep(await latestRound("EXPENSE", id));
        if (next[0] && next[0].stepNo !== r.stepNo) after(() => emailExpenseApprovers("EXPENSE", id));
        return done("Your approval is recorded. The claim moves on to the next approver.");
      }
      const paid = await finishApproval(id);
      after(() => syncBooks(c.companyId));
      after(() => emailExpenseDecision("EXPENSE", id, "approved", user.name, comment));
      return done(paid.dueOn ? `Approved. ${formatMoney(toPay(paid), paid.currencyCode)} will be paid on ${longDate(paid.dueOn)}.` : "Approved. There is nothing to pay back.");
    }
    case "remind": {
      if (!mine || c.status !== "IN_APPROVAL") return fail("This claim is not waiting for approval.");
      after(() => emailExpenseApprovers("EXPENSE", id, true));
      return done("We sent a reminder to the approver.");
    }
    case "take_back": {
      if (!mine) return fail("Only the owner can take a claim back.");
      const { count } = await db.expenseClaim.updateMany({ where: { id, status: "IN_APPROVAL" }, data: { status: "DRAFT", comment: null, advance: 0, advances: [] } });
      if (!count) return fail("Only a claim that waits for approval can be taken back.");
      await cancelOpenTasks("EXPENSE", id);
      await log("taken_back");
      return done("Taken back. You can change it and send it again.");
    }
    case "delete": {
      if (!mine || c.status !== "DRAFT") return fail("Only your own claims that are not sent can be deleted.");
      await db.$transaction([
        db.expense.updateMany({ where: { claimId: id }, data: { claimId: null, companyAmount: null, companyVat: null, overLimit: null, warnings: [] } }),
        db.approvalTask.deleteMany({ where: { docType: "EXPENSE", docId: id } }),
        db.expenseClaim.delete({ where: { id } }),
      ]);
      await log("deleted");
      refresh();
      return go("/expenses", { msg: `${c.number} deleted. Its expenses are back in your list.` });
    }
    case "finance_back": {
      if (!finance || c.status !== "APPROVED") return fail("Only Finance can send back an approved claim before it is paid.");
      if (mine) return fail("This is your own claim.");
      if (c.exportedAt) return fail("This claim was already exported for the accounts, so it cannot be changed. Correct it in your accounts.");
      if (!comment) return fail("Please write what has to be corrected.");
      const wrong = await takeClaimBack(c.companyId, id, async (forget) => {
        const { count } = await db.expenseClaim.updateMany({ where: { id, status: "APPROVED", exportedAt: null }, data: { status: "DRAFT", comment, approvedAt: null, dueOn: null, advance: 0, advances: [], ...forget } });
        return count ? null : "This claim has changed in the meantime. Please look again.";
      });
      if (wrong) return fail(wrong);
      await log("sent_back", { comment, by: "finance" });
      after(() => emailExpenseDecision("EXPENSE", id, "sent back", user.name, comment));
      const left = c.booksId && (await shownLink(c.companyId))?.org !== c.booksOrg;
      return done(left ? "Sent back to the employee. Its bill is still in the accounting program that was connected before. Please delete it there." : "Sent back to the employee.");
    }
    case "undo_paid": {
      if (!finance || c.status !== "PAID" || !c.paidOn) return fail("Only Finance can undo a payment.");
      const wrong = await booksBlockChange({ companyId: c.companyId, kind: "INVOICE", booksId: c.booksId, booksOrg: c.booksOrg });
      if (wrong) return fail(wrong);
      await db.expenseClaim.update({ where: { id }, data: { status: "APPROVED", paidOn: null, paidById: null } });
      await log("payment_undone");
      return done("The payment is undone. The claim is back on the list To pay.");
    }
  }
  return fail("This is not possible now.");
}

// ---------- Finance ----------

export async function payAction(fd: FormData) {
  const { user, access, company } = await requireExpenses("finance");
  const path = text(fd, "back") === "claim" ? `/expenses/claims/${String(fd.get("ids") ?? "")}` : "/expenses/pay";
  const paidOn = day(text(fd, "paidOn"));
  if (!paidOn) return go(path, { error: "Enter the payment date." });
  if (paidOn.getTime() > today().getTime() + 14 * 86_400_000) return go(path, { error: "The payment date is too far in the future." });
  const ids = fd.getAll("ids").map(String), trips = fd.getAll("trips").map(String);
  if (!ids.length && !trips.length) return go(path, { error: "Choose at least one payment." });
  const claims = await db.expenseClaim.findMany({ where: { id: { in: ids }, companyId: access.companyId, status: "APPROVED" } });
  const advances = await db.expenseTrip.findMany({ where: { id: { in: trips }, companyId: access.companyId, status: "APPROVED", advanceAsked: { gt: 0 }, advancePaidOn: null } });
  const paid: string[] = [], given: string[] = [];
  for (const c of claims) {
    // Only counts once, also when two people click at the same time.
    const { count } = await db.expenseClaim.updateMany({ where: { id: c.id, status: "APPROVED" }, data: { status: "PAID", paidOn, paidById: user.id } });
    if (!count) continue;
    paid.push(c.id);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "expense.paid", entityType: "ExpenseClaim", entityId: c.id, details: { number: c.number, amount: toPay(c), paidOn: paidOn.toISOString().slice(0, 10) } });
  }
  for (const t of advances) {
    const { count } = await db.expenseTrip.updateMany({ where: { id: t.id, advancePaidOn: null }, data: { advancePaidOn: paidOn, advancePaidById: user.id } });
    if (!count) continue;
    given.push(t.id);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "trip.advance_paid", entityType: "ExpenseTrip", entityId: t.id, details: { number: t.number, amount: Number(t.advanceAsked) } });
  }
  after(async () => { await emailPaid(paid); for (const t of given) await emailAdvancePaid(t); });
  refresh();
  const total = sum([...claims.filter((c) => paid.includes(c.id)).map(toPay), ...advances.filter((t) => given.includes(t.id)).map((t) => Number(t.advanceAsked))]);
  return go(path, paid.length + given.length ? { msg: `${plural(paid.length + given.length, "payment")} marked as paid, ${formatMoney(total, company.currencyCode)} in total. Each person gets an email.` } : { error: "These payments were already marked as paid." });
}

const amountRule = (label: string) => z.coerce.number({ message: `${label} must be a number` }).min(0, `${label} cannot be negative`).max(1e9);
const days = (label: string, max = 365) => z.coerce.number({ message: `${label}: enter a number of days` }).int(`${label}: enter whole days`).min(0, `${label}: 0 or more`).max(max, `${label}: at most ${max}`);
const settingsSchema = z.object({
  payMode: z.enum(["MONTHLY", "WEEKLY", "DAYS"]),
  payDay: z.coerce.number().int().min(1).max(31), payCutoff: z.coerce.number().int().min(1).max(31), payWeekday: z.coerce.number().int().min(1).max(7), payAfterDays: days("Days after the approval", 180),
  distanceRate: amountRule("Own car rate").max(1000), distanceUnit: z.enum(["km", "mile"]),
  receiptFrom: amountRule("Receipt needed from"), noApprovalUpTo: amountRule("Small claims"), oldReceiptDays: days("Old receipts"), approverRemind: days("Reminder to approvers"), unsentRemind: days("Reminder to employees"),
  tripApprovalAbove: amountRule("Trip approval"), advanceMax: amountRule("Money in advance"),
});
const SWITCHES = ["allowOverLimit", "aiReading", "companyCards", "tripApproval", "advances"] as const;

export async function saveSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, access } = await requireExpenses("finance");
  const parsed = settingsSchema.safeParse(Object.fromEntries(Object.keys(settingsSchema.shape).map((k) => [k, String(fd.get(k) ?? "").replace(",", ".") || "0"])));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const data = { ...parsed.data, ...Object.fromEntries(SWITCHES.map((k) => [k, fd.get(k) === "on"])) };
  await db.expenseSettings.update({ where: { companyId: access.companyId }, data });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "expense.settings_changed", entityType: "ExpenseSettings", entityId: access.companyId, details: data });
  refresh();
  return go("/expenses/settings", { msg: "Settings saved." });
}

// What happens with expenses in Xero or QuickBooks.
export async function saveBooks(fd: FormData) {
  const { user, access, settings } = await requireExpenses("finance"), path = "/expenses/settings", { companyId } = access;
  const link = await shownLink(companyId);
  if (!link) return go(path, { error: "No accounting program is connected. A company admin connects it under Settings." });
  if (fd.get("op") === "read") {
    try { await (link.program === "Xero" ? readLists : readQbLists)(companyId); } catch (e) {
      if (!(e instanceof BooksError)) throw e;
      return go(path, { error: e.kind === "broken" ? `${link.program} no longer accepts the connection. A company admin connects it again under Settings, ${link.program}.` : `${link.program} does not answer right now. Please try again in a few minutes.` });
    }
    return go(path, { msg: "The accounts are up to date." });
  }
  const lists = link.program === "Xero" ? listsOf(await db.xeroLink.findUniqueOrThrow({ where: { companyId } })) : qbListsOf(await db.quickbooksLink.findUniqueOrThrow({ where: { companyId } }));
  const pick = (k: string, ids: string[]) => { const v = text(fd, k); return v && ids.includes(v) ? v : null; };
  const booksCards = fd.get("cards") === "yes", booksCardAccount = pick("cardAccount", (lists.banks ?? []).map((b) => b.id));
  const booksAdvanceAccount = pick("advanceAccount", (lists.accounts ?? []).map((a) => ("id" in a ? a.id : a.code)));
  if (booksCards && !booksCardAccount) return go(path, { error: "Choose the account of the company card. If it is missing in the list, read the accounts again." });
  const send = fd.get("send") === "on";
  await db.expenseSettings.update({ where: { companyId }, data: { booksFrom: send ? settings.booksFrom ?? new Date() : null, booksReadPaid: fd.get("readPaid") === "on", booksCards, booksCardAccount, booksAdvanceAccount } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "expense.settings_changed", entityType: "ExpenseSettings", entityId: companyId, details: { accountingProgram: link.program, send, cards: booksCards } });
  await retryClaims(companyId);
  refresh();
  return go(path, { msg: "Saved." });
}
// A missing account may have been the reason why a claim was not sent.
async function retryClaims(companyId: string) {
  await db.expenseClaim.updateMany({ where: { companyId, booksDoneAt: null, booksError: { not: null } }, data: { booksError: null, booksAsked: true } });
  after(() => syncBooks(companyId));
}

// Send a claim to the accounting program, try again, or look now what is paid.
export async function claimBooksAction(fd: FormData) {
  const { access } = await requireExpenses("finance"), { companyId } = access, id = String(fd.get("booksId") ?? ""), path = fd.get("from") === "page" ? `/expenses/claims/${id}` : "/expenses/pay";
  const name = (await shownLink(companyId))?.program ?? "the accounting program";
  if (id) {
    const { count } = await db.expenseClaim.updateMany({ where: { id, companyId, status: { in: ["APPROVED", "PAID"] } }, data: { booksAsked: true, booksError: null } });
    if (!count) return go(path, { error: `Only an approved claim can go to ${name}.` });
  }
  const r = await syncBooks(companyId, { look: true, claim: id || undefined }), c = id ? await db.expenseClaim.findUnique({ where: { id }, select: { booksDoneAt: true, booksError: true } }) : null;
  refresh();
  if (r.problem) return go(path, { error: r.problem });
  if (c?.booksError) return go(path, { error: `Not sent to ${name}: ${c.booksError}` });
  if (id) return go(path, { msg: c?.booksDoneAt ? `The claim is in ${name}.` : `The app sends it to ${name} in a few minutes.` });
  return go(path, { msg: r.claims ? `${r.claims === 1 ? "1 claim is" : `${r.claims} claims are`} paid in ${name} and marked as paid here. Each person gets an email.` : `Looked in ${name}. Nothing new is paid.` });
}

const typeSchema = z.object({
  name: z.string().trim().min(2, "Enter a name for the type").max(60),
  limitAmount: z.union([z.literal("").transform(() => null), amountRule("Limit")]),
  limitPer: z.enum(["EXPENSE", "NIGHT", "DAY", "PERSON"]),
});
export async function saveType(fd: FormData) {
  const { user, access } = await requireExpenses("finance");
  const path = "/expenses/settings", companyId = access.companyId, id = text(fd, "id");
  const old = id ? await db.expenseType.findFirst({ where: { id, companyId } }) : null;
  if (id && !old) return go(path, { error: "Type not found." });
  const parsed = typeSchema.safeParse({ name: fd.get("name"), limitAmount: String(fd.get("limitAmount") ?? "").trim().replace(",", "."), limitPer: fd.get("limitPer") ?? "EXPENSE" });
  if (!parsed.success) return go(path, { error: parsed.error.issues[0].message });
  const glAccountId = text(fd, "glAccountId"), categoryId = text(fd, "categoryId");
  if (glAccountId && !(await db.glAccount.count({ where: { id: glAccountId, companyId } }))) return go(path, { error: "Account not found." });
  if (categoryId && !(await db.category.count({ where: { id: categoryId, tenantId: user.tenantId } }))) return go(path, { error: "Category not found." });
  if (await db.expenseType.count({ where: { companyId, name: { equals: parsed.data.name, mode: "insensitive" }, id: { not: id ?? "" } } })) return go(path, { error: `There is already a type "${parsed.data.name}".` });
  const data = { ...parsed.data, ...(old?.isDistance ? { limitAmount: null, limitPer: "EXPENSE" as const } : {}), glAccountId, categoryId, needsGuests: !old?.isDistance && fd.get("needsGuests") === "on" };
  if (old) await db.expenseType.update({ where: { id: old.id }, data: { ...data, isActive: fd.get("isActive") === "on" } });
  else await db.expenseType.create({ data: { ...data, companyId, sortOrder: await db.expenseType.count({ where: { companyId } }) } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "expense.settings_changed", entityType: "ExpenseType", details: { type: data.name, limit: data.limitAmount } });
  if (glAccountId && glAccountId !== old?.glAccountId) await retryClaims(companyId);
  refresh();
  return go(path, { msg: `"${data.name}" saved.` });
}

// ---------- Trips ----------

export async function saveTrip(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, access, company, settings } = await requireExpenses();
  const id = text(fd, "id"), companyId = access.companyId;
  const old = id ? await db.expenseTrip.findFirst({ where: { id, userId: user.id, status: "DRAFT" } }) : null;
  if (id && !old) return { error: "This trip was already sent. Take it back first." };
  const title = text(fd, "title", 120), startsOn = day(text(fd, "startsOn")), endsOn = day(text(fd, "endsOn"));
  if (!title) return { error: "Write where you go and why, e.g. \"Customer visit in Munich\"." };
  if (!startsOn || !endsOn) return { error: "Enter the first and the last day." };
  if (endsOn < startsOn) return { error: "The last day is before the first day." };
  const types = await db.expenseType.findMany({ where: { companyId }, select: { id: true } });
  let raw: unknown = [];
  try { raw = JSON.parse(String(fd.get("estimates") ?? "[]")); } catch { /* treated as empty */ }
  const estimates = (Array.isArray(raw) ? raw : []).slice(0, 40).flatMap((x) => {
    const amount = Number(String(x?.amount ?? "").replace(",", "."));
    return types.some((t) => t.id === x?.typeId) && amount > 0 && amount < 1e9 ? [{ typeId: String(x.typeId), note: String(x.note ?? "").trim().slice(0, 150), amount: cents(amount) }] : [];
  });
  if (!estimates.length) return { error: "Add at least one cost you expect, with a type and an amount." };
  const estimate = sum(estimates.map((e) => e.amount)), advanceAsked = settings.advances ? cents(number(fd, "advanceAsked") ?? 0) : 0;
  if (!(advanceAsked >= 0)) return { error: "Enter the money in advance as a number." };
  if (advanceAsked > Number(settings.advanceMax)) return { error: `The most you can ask in advance is ${formatMoney(settings.advanceMax, company.currencyCode)}.` };
  if (advanceAsked > estimate) return { error: "The money in advance is higher than the costs you expect." };
  const data = { title, startsOn, endsOn, estimates, estimate, advanceAsked, currencyCode: company.currencyCode, departmentId: access.departmentId, comment: null };
  const t = old ? await db.expenseTrip.update({ where: { id: old.id }, data }) : await db.expenseTrip.create({ data: { ...data, tenantId: user.tenantId, companyId, userId: user.id, number: await nextNumber(companyId, "trip") } });

  // Money in advance is always approved by somebody. A trip needs approval above the limit that Finance set.
  if (!needsTripApproval(settings, estimate) && !advanceAsked) {
    await db.expenseTrip.update({ where: { id: t.id }, data: { status: "APPROVED", submittedAt: new Date() } });
    refresh();
    return go(`/expenses/trips/${t.id}`, { msg: "Trip saved. It needs no approval. Choose it on your receipts to see what the trip really costs." });
  }
  const chain = await buildChain({ companyId, docType: "EXPENSE_TRIP", amount: estimate, departmentId: access.departmentId, categoryIds: [], submitter: { id: user.id, managerId: user.managerId } });
  await db.$transaction(async (tx) => {
    await startApproval(tx, { tenantId: user.tenantId, companyId, docType: "EXPENSE_TRIP", docId: t.id }, chain);
    await tx.expenseTrip.update({ where: { id: t.id }, data: { status: "IN_APPROVAL", submittedAt: new Date() } });
  });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "trip.submitted", entityType: "ExpenseTrip", entityId: t.id, details: { number: t.number, estimate, advanceAsked, approvers: chain.map((c) => c.label) } });
  after(() => emailExpenseApprovers("EXPENSE_TRIP", t.id));
  refresh();
  return go(`/expenses/trips/${t.id}`, { msg: `Sent for approval: ${[...new Set(chain.map((c) => c.label))].join(" → ")}.` });
}

export async function tripAction(fd: FormData) {
  const { user, access } = await requireExpenses();
  const id = String(fd.get("id") ?? ""), op = String(fd.get("op") ?? ""), path = `/expenses/trips/${id}`;
  const t = await db.expenseTrip.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!t || !(await canSeeDoc(user, access, "EXPENSE_TRIP", t))) return go("/expenses", { error: "Trip not found." });
  const mine = t.userId === user.id, comment = text(fd, "comment");
  const log = (action: string, details: Record<string, unknown> = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `trip.${action}`, entityType: "ExpenseTrip", entityId: id, details: { number: t.number, ...details } as never });
  const done = (msg: string) => { refresh(); return go(path, { msg }); };
  const fail = (error: string) => go(path, { error });
  switch (op) {
    case "approve":
    case "reject":
    case "send_back": {
      if (t.status !== "IN_APPROVAL") return fail("This trip is not waiting for approval.");
      if (op !== "approve" && !comment) return fail("Please write why.");
      const r = await decide(user, "EXPENSE_TRIP", id, t.userId, op === "approve", comment);
      if ("error" in r) return fail(r.error ?? "Not allowed.");
      if (r.outcome === "REJECTED") {
        const back = op === "send_back";
        await db.expenseTrip.update({ where: { id }, data: { status: back ? "DRAFT" : "REJECTED", comment } });
        await log(back ? "sent_back" : "rejected", { comment });
        after(() => emailExpenseDecision("EXPENSE_TRIP", id, back ? "sent back" : "rejected", user.name, comment));
        refresh();
        return go("/approvals", {});
      }
      await log("approved", { step: r.label });
      if (r.outcome === "WAITING") {
        const next = activeStep(await latestRound("EXPENSE_TRIP", id));
        if (next[0] && next[0].stepNo !== r.stepNo) after(() => emailExpenseApprovers("EXPENSE_TRIP", id));
        return done("Your approval is recorded. The trip moves on to the next approver.");
      }
      await db.expenseTrip.update({ where: { id }, data: { status: "APPROVED" } });
      after(() => emailExpenseDecision("EXPENSE_TRIP", id, "approved", user.name, comment));
      return done("Trip approved.");
    }
    case "change": {
      if (!mine || !["IN_APPROVAL", "APPROVED"].includes(t.status)) return fail("This trip cannot be changed now.");
      if (t.advancePaidOn) return fail("The money in advance was already paid, so the plan cannot be changed. Add your receipts instead.");
      await db.expenseTrip.update({ where: { id }, data: { status: "DRAFT", comment: null } });
      await cancelOpenTasks("EXPENSE_TRIP", id);
      refresh();
      return go(path, {});
    }
    case "cancel": {
      if (!mine || ["CANCELLED", "REJECTED"].includes(t.status)) return fail("This trip cannot be cancelled.");
      if (await db.expense.count({ where: { tripId: id } })) return fail("This trip has expenses. Remove the trip from them first.");
      await db.expenseTrip.update({ where: { id }, data: { status: "CANCELLED" } });
      await cancelOpenTasks("EXPENSE_TRIP", id);
      await log("cancelled");
      return done(t.advancePaidOn ? "Trip cancelled. Please give the money in advance back to Finance." : "Trip cancelled.");
    }
    case "returned": {
      if (!access.finance || access.companyId !== t.companyId || !t.advancePaidOn) return fail("Only Finance can record this.");
      const amount = cents(number(fd, "amount") ?? 0), open = (await openAdvances([id]))[0]?.open ?? 0;
      if (!(amount > 0) || amount > open) return fail(`Enter an amount up to ${formatMoney(open, t.currencyCode)}.`);
      await db.expenseTrip.update({ where: { id }, data: { advanceReturned: { increment: amount } } });
      await log("advance_returned", { amount });
      return done(`${formatMoney(amount, t.currencyCode)} recorded as given back.`);
    }
  }
  return fail("This is not possible now.");
}
