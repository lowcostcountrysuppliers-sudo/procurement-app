"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { activeStep, buildChain, cancelOpenTasks, decide, latestRound, startApproval } from "@/lib/approvals";
import { basketOf, canShop, canUseCatalog, shopMembership } from "@/lib/catalog";
import { readTyped, today } from "@/lib/dates";
import { round2 } from "@/lib/po";
import { ratesTo, shopOffers } from "@/lib/shop";
import { blockedSuppliers, canSeeRequest, finishRequest, isBuyerOf, REQUEST_INCLUDE } from "@/lib/requests";
import { emailAnswer, emailDraftsReady, emailQuestion, emailRequestApprovers, emailRequestDecision } from "@/lib/request-mail";

export type SendState = { error?: string };
const MAX_LINES = 200;
const go = (path: string, msg: Record<string, string> = {}) => redirect(`${path}${Object.keys(msg).length ? `?${new URLSearchParams(msg)}` : ""}`);
const text = (f: FormData, k: string, max = 500) => String(f.get(k) ?? "").trim().slice(0, max);
const number = (n: number) => `REQ-${String(n).padStart(6, "0")}`;
const refresh = () => { revalidatePath("/catalog", "layout"); revalidatePath("/approvals"); revalidatePath("/dashboard"); revalidatePath("/purchase-orders"); };

async function requireShopper() {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  return user;
}
// Empty is allowed; anything typed must be a date from today.
function neededBy(f: FormData): { error: string } | { date: Date | null } {
  const raw = text(f, "neededBy"), iso = readTyped(raw, true);
  if (!raw) return { date: null };
  if (!iso) return { error: "Please enter the date as day/month/year, for example 25/12/2026." };
  return new Date(iso) < today() ? { error: "\"Needed by\" is in the past." } : { date: new Date(iso) };
}

export async function sendRequest(_prev: SendState, fd: FormData): Promise<SendState> {
  const user = await requireShopper();
  if (canUseCatalog(user)) return { error: "You are a buyer, so you order directly from your basket." };
  const m = shopMembership(user), t = user.tenantId, companyId = m.companyId, currency = m.company.currencyCode;
  for (const [k, v] of fd.entries()) if (k.startsWith("q_")) {
    const qty = Math.round(Number(String(v).replace(",", ".")) * 1e4) / 1e4;
    if (!(qty > 0) || qty > 1e9) return { error: "Enter a quantity above 0. To take a product out, click Remove." };
    await db.catalogBasketItem.updateMany({ where: { userId: user.id, id: k.slice(2) }, data: { quantity: qty } });
  }
  const purpose = text(fd, "purpose", 200), needed = neededBy(fd), shipTo = text(fd, "shipTo") || null;
  if (!purpose) return { error: "Please write what it is for. Your manager reads this first." };
  if ("error" in needed) return needed;
  const groups = await basketOf(user, companyId), lines = groups.flatMap((g) => g.lines.map((l) => ({ ...l, currency: g.currency })));
  if (!lines.length) return { error: "Your basket is empty." };
  const gone = lines.find((l) => !l.offer.available), blocked = groups.find((g) => g.blocked)?.blocked;
  if (gone) return { error: `${gone.offer.description} is no longer available. Please remove it.` };
  if (blocked) return { error: blocked.replace("receive POs.", "receive orders. Please remove its products.") };
  if (lines.length > MAX_LINES) return { error: `A request can have at most ${MAX_LINES} products. Please send a part of them first.` };
  const rates = await ratesTo(currency, lines.map((l) => l.currency!)), sums = lines.map((l) => { const s = round2(l.price!.price * l.qty); return rates[l.currency!] === undefined ? null : s * rates[l.currency!]; });
  const total = sums.some((s) => s === null) ? null : round2(sums.reduce<number>((a, s) => a + s!, 0));
  if (total !== null && total >= 1e15) return { error: "The amount is too high. Please check the quantities." };
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { requestDirectLimit: true } }), limit = Number(company.requestDirectLimit);
  // Without an exchange rate the amount is unknown, so the manager decides.
  const auto = limit > 0 && total !== null && total <= limit;
  const chain = auto ? [] : await buildChain({ companyId, docType: "PURCHASE_REQUEST", amount: total, categoryIds: [], departmentId: m.departmentId, submitter: { id: user.id, managerId: user.managerId } });
  const changing = await db.purchaseRequest.findFirst({ where: { userId: user.id, companyId, status: "DRAFT", inBasket: true }, select: { id: true } });
  const sent = await db.$transaction(async (tx) => {
    // A second click finds the basket already empty.
    const taken = await tx.catalogBasketItem.deleteMany({ where: { userId: user.id, id: { in: lines.map((l) => l.id) } } });
    if (taken.count !== lines.length) return null;
    const data = {
      status: "IN_APPROVAL" as const, purpose, neededBy: needed.date, shipTo, currencyCode: currency, total, departmentId: m.departmentId, submittedAt: new Date(), comment: null, commentById: null, inBasket: false,
      lines: { create: lines.map(({ offer: o, qty, price, currency: c }, i) => ({ lineNo: i + 1, itemId: o.itemId, supplierId: o.supplierId, supplierName: o.supplierName, description: o.description, supplierPartNo: o.supplierPartNo, erpPartNo: o.erpPartNo, imageUrl: o.imageUrl, unit: o.unit, quantity: qty, unitPrice: price!.price, currencyCode: c!, contractNumber: price!.contract })) },
    };
    let r: { id: string; number: string };
    if (changing) {
      await tx.purchaseRequestLine.deleteMany({ where: { requestId: changing.id } });
      r = await tx.purchaseRequest.update({ where: { id: changing.id }, data, select: { id: true, number: true } });
    } else {
      const c = await tx.company.update({ where: { id: companyId }, data: { nextRequestNumber: { increment: 1 } }, select: { nextRequestNumber: true } });
      r = await tx.purchaseRequest.create({ data: { ...data, tenantId: t, companyId, userId: user.id, number: number(c.nextRequestNumber - 1) }, select: { id: true, number: true } });
    }
    if (!auto) await startApproval(tx, { tenantId: t, companyId, docType: "PURCHASE_REQUEST", docId: r.id }, chain);
    return r;
  });
  if (!sent) return { error: "This was already sent. Look under My requests." };
  await audit({ tenantId: t, userId: user.id, action: auto ? "request.auto_approved" : "request.submitted", entityType: "PurchaseRequest", entityId: sent.id, details: { number: sent.number, total } });
  if (auto) {
    const made = await finishRequest(sent.id, null);
    if (made) after(() => emailDraftsReady(sent.id, made));
  } else after(() => emailRequestApprovers(sent.id));
  refresh();
  go("/catalog/requests", { msg: auto ? `${sent.number} is with the buyer. It is a small request, so no approval was needed.` : `${sent.number} is sent. You get an email as soon as it is decided.` });
  return {};
}

export async function askBuyer(_prev: SendState, fd: FormData): Promise<SendState> {
  const user = await requireShopper(), m = shopMembership(user), question = text(fd, "question", 1000), needed = neededBy(fd);
  if (question.length < 5) return { error: "Please describe what you need." };
  if ("error" in needed) return needed;
  const r = await db.$transaction(async (tx) => {
    const c = await tx.company.update({ where: { id: m.companyId }, data: { nextRequestNumber: { increment: 1 } }, select: { nextRequestNumber: true, currencyCode: true } });
    return tx.purchaseRequest.create({ data: { tenantId: user.tenantId, companyId: m.companyId, userId: user.id, number: number(c.nextRequestNumber - 1), status: "ASKED", purpose: question, neededBy: needed.date, currencyCode: c.currencyCode, departmentId: m.departmentId, submittedAt: new Date() } });
  });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "request.asked", entityType: "PurchaseRequest", entityId: r.id, details: { number: r.number } });
  after(() => emailQuestion(r.id));
  refresh();
  go("/catalog/requests", { msg: `${r.number} is sent to the buyer. You get an email with the answer.` });
  return {};
}

export async function requestAction(fd: FormData) {
  const user = await requireShopper(), id = text(fd, "id"), op = text(fd, "op"), path = `/catalog/requests/${id}`, comment = text(fd, "comment", 1000) || null;
  const r = await db.purchaseRequest.findFirst({ where: { id, tenantId: user.tenantId }, include: REQUEST_INCLUDE });
  if (!r || !(await canSeeRequest(user, r))) return go("/catalog/requests", { error: "Request not found." });
  const mine = r.userId === user.id, fail = (error: string) => go(path, { error });
  const log = (action: string, details: Record<string, unknown> = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `request.${action}`, entityType: "PurchaseRequest", entityId: id, details: { number: r.number, ...details } as never });

  switch (op) {
    case "approve":
    case "reject":
    case "send_back": {
      if (r.status !== "IN_APPROVAL") return fail("This request is not waiting for approval.");
      if (op !== "approve" && !comment) return fail(op === "reject" ? "Please write why you reject it." : "Please write what should be changed.");
      if (op === "approve") {
        const blocked = await blockedSuppliers(user.tenantId, r);
        if (blocked.length) return fail(`${blocked.join(", ")} is no longer an approved supplier. Please send the request back.`);
      }
      const d = await decide(user, "PURCHASE_REQUEST", id, r.userId, op === "approve", comment);
      if ("error" in d) return fail(d.error === "You created this document, so someone else in this approval step must decide." ? "This is your own request, so someone else must decide." : d.error ?? "Not allowed.");
      if (d.outcome === "REJECTED") {
        const back = op === "send_back";
        await db.purchaseRequest.update({ where: { id }, data: { status: back ? "DRAFT" : "REJECTED", comment, commentById: user.id } });
        await log(back ? "sent_back" : "rejected", { comment });
        after(() => emailRequestDecision(id, back ? "sent back" : "rejected", user.name, comment));
        refresh();
        return go("/approvals");
      }
      await log("approved");
      if (d.outcome === "WAITING") {
        const next = activeStep(await latestRound("PURCHASE_REQUEST", id));
        if (next[0] && next[0].stepNo !== d.stepNo) after(() => emailRequestApprovers(id));
        refresh();
        return go(path, { msg: "Your approval is recorded. The request moves on to the next approver." });
      }
      if (comment) await db.purchaseRequest.update({ where: { id }, data: { comment, commentById: user.id } });
      const made = await finishRequest(id, user.id);
      if (made) after(async () => { await emailDraftsReady(id, made); await emailRequestDecision(id, "approved", user.name, comment); });
      refresh();
      return go(path, { msg: `Approved. The buyer now has ${made?.length === 1 ? "a draft PO" : `${made?.length ?? 0} draft POs`} and orders. You do not have to approve again.` });
    }
    case "remind": {
      if (!mine || r.status !== "IN_APPROVAL") return fail("This request is not waiting for approval.");
      after(() => emailRequestApprovers(id, true));
      return go(path, { msg: "We sent a reminder." });
    }
    case "take_back": {
      if (!mine) return fail("Only the person who sent it can take it back.");
      const { count } = await db.purchaseRequest.updateMany({ where: { id, status: "IN_APPROVAL" }, data: { status: "DRAFT", comment: null, commentById: null } });
      if (!count) return fail("Only a request that waits for approval can be taken back.");
      await cancelOpenTasks("PURCHASE_REQUEST", id);
      await log("taken_back");
      refresh();
      return go(path, { msg: "Taken back. You can change it and send it again, or delete it." });
    }
    case "delete": {
      if (!mine || !["DRAFT", "ASKED"].includes(r.status)) return fail("This request cannot be deleted any more.");
      await db.$transaction([db.approvalTask.deleteMany({ where: { docType: "PURCHASE_REQUEST", docId: id } }), db.purchaseRequest.deleteMany({ where: { id, status: { in: ["DRAFT", "ASKED"] } } })]);
      await log("deleted");
      refresh();
      return go("/catalog/requests", { msg: `${r.number} is deleted.` });
    }
    case "change":
    case "again": {
      if (!mine) return fail("Only the person who sent it can do this.");
      if (canUseCatalog(user) && op === "change") return fail("You are a buyer now, so you order directly from your basket.");
      if (op === "change" && r.status !== "DRAFT") return fail("Only a request that came back can be changed.");
      const ok = await shopOffers(user.tenantId, r.companyId, r.lines.flatMap((l) => l.itemId ?? [])), good = new Set(ok.filter((o) => o.price !== null || o.contract).map((o) => o.itemId));
      const lines = r.lines.filter((l) => l.itemId && good.has(l.itemId)), missing = r.lines.length - lines.length;
      if (!lines.length) return fail("None of these products is available any more.");
      const quantity = new Map<string, number>();
      for (const l of lines) quantity.set(l.itemId!, (quantity.get(l.itemId!) ?? 0) + Number(l.quantity));
      await db.$transaction([
        ...[...quantity].map(([itemId, q]) => db.catalogBasketItem.upsert({ where: { userId_itemId: { userId: user.id, itemId } }, create: { userId: user.id, itemId, quantity: q }, update: { quantity: q } })),
        ...(op === "change" ? [db.purchaseRequest.updateMany({ where: { userId: user.id, inBasket: true }, data: { inBasket: false } }), db.purchaseRequest.update({ where: { id }, data: { inBasket: true } })] : []),
      ]);
      refresh();
      const lost = missing ? ` ${missing} product${missing === 1 ? " is" : "s are"} no longer available and ${missing === 1 ? "was" : "were"} left out.` : "";
      return go("/catalog/basket", { msg: `${op === "change" ? `The products of ${r.number} are in your basket. Change them and send the request again.` : "The same products are in your basket, with today's prices."}${lost}` });
    }
    case "answer": {
      if (!isBuyerOf(user, r.companyId)) return fail("Only buyers can answer.");
      if (!["ASKED", "ANSWERED"].includes(r.status)) return fail("This is not a question.");
      if (!comment) return fail("Please write an answer.");
      await db.purchaseRequest.update({ where: { id }, data: { status: "ANSWERED", comment, commentById: user.id, approvedAt: new Date(), approvedById: user.id } });
      await log("answered");
      if (!mine) after(() => emailAnswer(id, user.name));
      refresh();
      return go(path, { msg: mine ? "Saved." : `${r.user.name} gets your answer by email.` });
    }
  }
  return fail("This is not possible now.");
}

// The employee does not want to change the request now: the basket stays, and a new request starts from it.
export async function stopChanging() {
  const user = await requireShopper();
  await db.purchaseRequest.updateMany({ where: { userId: user.id, inBasket: true }, data: { inBasket: false } });
  refresh();
  go("/catalog/basket");
}

export async function setQuantity(id: string, quantity: number) {
  const user = await requireShopper(), qty = Math.round(Number(quantity) * 1e4) / 1e4;
  if (qty > 0 && qty <= 1e9) await db.catalogBasketItem.updateMany({ where: { userId: user.id, id: String(id) }, data: { quantity: qty } });
}
export async function removeFromBasket(id: string) {
  const user = await requireShopper();
  await db.catalogBasketItem.deleteMany({ where: { userId: user.id, id: String(id) } });
  refresh();
}
