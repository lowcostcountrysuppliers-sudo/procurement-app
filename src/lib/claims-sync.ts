import "server-only";
import { audit } from "@/lib/audit";
import { BooksError, no } from "@/lib/books";
import type { BooksState, Driver, Link } from "@/lib/books-sync";
import { db } from "@/lib/db";
import { describe, toPay } from "@/lib/expenses";
import { emailPaid } from "@/lib/expense-mail";
import { bookingLines, fullDate, readVat, unitLabel } from "@/lib/expense-rules";
import type { ExpenseSettings, Prisma } from "@/generated/prisma/client";

// Approved expense claims in the accounting program. Called by books-sync.ts, which makes sure that only one run works on a company at a time.
// - what people paid with their own money becomes one bill to the employee, less the money paid in advance;
// - what was paid with a company card becomes one card payment per expense, if Finance wants that;
// - what the company paid itself is never sent, because it comes as an invoice.

export const CLAIM_INCLUDE = {
  user: { select: { id: true, name: true, email: true, employeeNumber: true } },
  expenses: { include: { type: { include: { glAccount: true } }, costCentre: true }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.ExpenseClaimInclude;
export type BooksClaim = Prisma.ExpenseClaimGetPayload<{ include: typeof CLAIM_INCLUDE }>;
export type BooksExpense = BooksClaim["expenses"][number];
export type ClaimLine = { text: string; gl: { id: string; code: string; name: string }; rate: number; net: number; vat: number; gross: number };
type SentPart = { id: string; as?: string; file?: () => Promise<unknown> };
// What each program does in its own way.
export type ClaimDriver = {
  bill(companyId: string, c: BooksClaim, lines: ClaimLine[], advanceAccount: string | null): Promise<SentPart>;
  card(companyId: string, c: BooksClaim, e: BooksExpense, lines: ClaimLine[], number: string, account: string): Promise<SentPart>;
  cardState(companyId: string, id: string): Promise<"gone" | "open" | "fixed">; // fixed: already matched with the bank
  removeCard(companyId: string, id: string): Promise<unknown>;
};

// One line per expense and VAT rate, on the GL account of the type.
export function claimLines(e: BooksExpense): ClaimLine[] {
  const total = Number(e.companyAmount ?? 0), amount = Number(e.amount ?? 0), name = e.type?.name ?? describe(e);
  const gl = e.type?.glAccount ?? no(`"${name}" has no GL account. Choose it under Settings, Types and limits.`);
  const text = [name, describe(e), e.type?.isDistance && `${Number(e.distance)} ${unitLabel(e.distanceUnit)} × ${Number(e.distanceRate)}`, e.spentOn && fullDate(e.spentOn), e.costCentre && `Cost centre ${e.costCentre.code}`, e.projectNo && `Project ${e.projectNo}`].filter(Boolean).join(", ");
  return bookingLines(total, amount ? total / amount : 0, readVat(e.vat)).map((l) => ({ text, gl, rate: l.rate, net: l.net, vat: l.vat, gross: l.gross }));
}

// Claims approved from this moment on are sent by themselves. Null: Finance has not switched it on.
export const sendsFrom = (link: Link, s: Pick<ExpenseSettings, "booksFrom">) => (s.booksFrom ? new Date(Math.max(s.booksFrom.getTime(), link.connectedAt.getTime())) : null);
const NOT_THERE = { booksId: null, booksOrg: null, booksDoneAt: null, booksNoFile: false };
type Found = { driver: Driver; link: Link };
const log = (link: Link, c: { id: string; tenantId: string; number: string }, action: string, details: Record<string, string | number> = {}) => audit({ tenantId: c.tenantId, action: `expense.${link.program.toLowerCase()}_${action}`, entityType: "ExpenseClaim", entityId: c.id, details: { number: c.number, ...details } });

async function sendOne({ driver, link }: Found, s: ExpenseSettings, c: BooksClaim) {
  const own = c.expenses.filter((e) => e.paidWith === "OWN"), cards = s.booksCards ? c.expenses.filter((e) => e.paidWith === "CARD" && Number(e.companyAmount) > 0) : [];
  const attach = async (part: SentPart) => {
    try { await part.file?.(); } catch (e) {
      if (!(e instanceof BooksError)) throw e;
      await db.expenseClaim.update({ where: { id: c.id }, data: { booksNoFile: true } });
      await log(link, c, "no_file", { why: e.message });
    }
  };
  // Every missing account is found before anything is sent, so a claim does not arrive in halves.
  const lines = new Map([...own, ...cards].map((e) => [e.id, claimLines(e)])), account = cards.length ? s.booksCardAccount ?? no("Choose the account of the company card under Settings.") : "";
  if (own.length && !c.booksId) {
    const bill = await driver.claims.bill(link.companyId, c, own.flatMap((e) => lines.get(e.id)!), s.booksAdvanceAccount);
    await db.expenseClaim.update({ where: { id: c.id }, data: { booksId: bill.id, booksOrg: link.org } });
    await log(link, c, "sent", { amount: toPay(c), ...(bill.as ? { as: bill.as } : {}) });
    await attach(bill);
  }
  for (const e of cards) if (!e.booksId) {
    const payment = await driver.claims.card(link.companyId, c, e, lines.get(e.id)!, `${c.number}-${String(c.expenses.indexOf(e) + 1).padStart(2, "0")}`, account);
    await db.$transaction([db.expense.update({ where: { id: e.id }, data: { booksId: payment.id } }), db.expenseClaim.update({ where: { id: c.id }, data: { booksOrg: link.org } })]);
    await log(link, c, "card_sent", { amount: Number(e.companyAmount) });
    await attach(payment);
  }
  await db.expenseClaim.update({ where: { id: c.id }, data: { booksOrg: link.org, booksDoneAt: new Date(), booksError: null } });
  return own.length > 0 || cards.length > 0;
}

// Deleted there by hand? Then it counts as not sent.
async function forgetGone({ driver, link }: Found, c: BooksClaim) {
  let gone = false;
  if (c.booksId && (await driver.state(link.companyId, { kind: "INVOICE", booksId: c.booksId })) === "gone") { gone = true; await db.expenseClaim.update({ where: { id: c.id }, data: { booksId: null } }); }
  for (const e of c.expenses) if (e.booksId && (await driver.claims.cardState(link.companyId, e.booksId)) === "gone") { gone = true; await db.expense.update({ where: { id: e.id }, data: { booksId: null } }); }
  if (gone) await db.expenseClaim.update({ where: { id: c.id }, data: { booksDoneAt: null, booksNoFile: false } });
}

// "again": the claim for which Finance clicked Send or Try again.
export async function runClaims(found: Found, o: { look?: boolean; claim?: string }, perRun: number) {
  const { driver, link } = found, { companyId } = link, out = { sent: 0, paid: 0 };
  const s = await db.expenseSettings.findUnique({ where: { companyId } }), from = s && sendsFrom(link, s);
  if (!s) return out;
  const mine = { companyId, booksOrg: link.org };
  if (o.claim) {
    const c = await db.expenseClaim.findFirst({ where: { ...mine, id: o.claim }, include: CLAIM_INCLUDE });
    if (c) await forgetGone(found, c);
  }
  const waiting = await db.expenseClaim.findMany({
    where: { companyId, status: { in: ["APPROVED", "PAID"] }, booksDoneAt: null, booksError: null, OR: [{ booksAsked: true }, ...(from ? [{ approvedAt: { gte: from }, exportedAt: null }] : [])] },
    include: CLAIM_INCLUDE, orderBy: { approvedAt: "asc" }, take: perRun,
  });
  for (const c of waiting) try { if (await sendOne(found, s, c)) out.sent++; } catch (e) {
    if (!(e instanceof BooksError) || e.kind !== "refused") throw e;
    await db.expenseClaim.update({ where: { id: c.id }, data: { booksError: e.message } });
  }
  if (!o.look || !s.booksReadPaid) return out;
  const open = await db.expenseClaim.findMany({ where: { ...mine, booksId: { not: null }, status: "APPROVED", booksError: null }, select: { id: true, tenantId: true, number: true, booksId: true, payable: true, advance: true } });
  const paid: string[] = [];
  if (open.length) for (const p of await driver.paid(link, open.map((c) => ({ kind: "INVOICE", booksId: c.booksId! })))) {
    const c = open.find((x) => x.booksId === p.booksId);
    if (!c) continue;
    if (p.on === "gone") { await db.expenseClaim.update({ where: { id: c.id }, data: { booksError: `It was deleted in ${link.program}. Try again sends it once more.` } }); continue; }
    const { count } = await db.expenseClaim.updateMany({ where: { id: c.id, status: "APPROVED" }, data: { status: "PAID", paidOn: p.on, paidById: null } });
    if (!count) continue;
    paid.push(c.id);
    await log(link, c, "paid", { amount: toPay(c), paidOn: p.on.toISOString().slice(0, 10) });
  }
  if (paid.length) await emailPaid(paid).catch((e) => console.error("Email about paid claims:", e instanceof Error ? e.message : e));
  out.paid = paid.length;
  return out;
}

// Finance sends an approved claim back to the employee: first it is taken out of the accounting program. The answer: null, or why it is not possible.
export async function removeClaim({ driver, link }: Found, claimId: string) {
  const { companyId, program } = link, c = await db.expenseClaim.findFirst({ where: { id: claimId, companyId, booksOrg: link.org }, include: CLAIM_INCLUDE });
  const cards = c?.expenses.filter((e) => e.booksId) ?? [];
  if (!c || (!c.booksId && !cards.length)) return;
  // First look at everything, then remove, so nothing is left in halves.
  const bill = c.booksId ? await driver.state(companyId, { kind: "INVOICE", booksId: c.booksId }) : "gone";
  if (bill === "paid") return no(`This claim is already paid in ${program}, completely or in part, so it cannot be sent back.`);
  const states = new Map<string, string>();
  for (const e of cards) states.set(e.id, await driver.claims.cardState(companyId, e.booksId!));
  if ([...states.values()].includes("fixed")) return no(`A card payment of this claim is already matched with the bank in ${program}, so it cannot be sent back. Please correct it in ${program}.`);
  for (const e of cards) {
    if (states.get(e.id) === "open") await driver.claims.removeCard(companyId, e.booksId!);
    await db.expense.update({ where: { id: e.id }, data: { booksId: null } });
  }
  if (bill === "open") await driver.remove(companyId, { ...c, kind: "INVOICE", booksFound: false });
  await db.expenseClaim.update({ where: { id: c.id }, data: NOT_THERE });
  await log(link, c, "removed");
}
export const CLAIM_FORGET = { ...NOT_THERE, booksError: null, booksAsked: false };

// ---------- What Finance sees ----------

type Shown = { status: string; approvedAt: Date | null; exportedAt: Date | null; booksId: string | null; booksOrg: string | null; booksError: string | null; booksAsked: boolean; booksDoneAt: Date | null; booksNoFile: boolean; expenses: { booksId: string | null; paidWith: string }[] };
export function claimState(link: Link, s: ExpenseSettings, c: Shown): BooksState | null {
  if (!["APPROVED", "PAID"].includes(c.status)) return null;
  const program = link.program, here = c.booksOrg === link.org, card = c.expenses.find((e) => e.booksId)?.booksId, from = sendsFrom(link, s);
  const url = !here ? undefined : c.booksId ? link.page({ kind: "INVOICE", booksId: c.booksId }) : card ? link.page({ kind: "CARD", booksId: card }) : undefined;
  if (c.booksError) return { program, state: "error", text: c.booksError, url };
  if (c.booksDoneAt && here) return url ? { program, state: "in", text: `In ${program}${c.booksNoFile ? ", without the receipts" : ""}`, url } : null;
  if (c.booksAsked || (from && c.approvedAt && c.approvedAt >= from && !c.exportedAt)) return { program, state: "sending", text: "Being sent" };
  // Nothing of this claim would be sent, or Finance does not use the link for expenses.
  if (!from || !c.expenses.some((e) => e.paidWith === "OWN" || (e.paidWith === "CARD" && s.booksCards))) return null;
  return { program, state: "old", text: c.exportedAt ? "It was already in an Excel file for your accounts" : `Approved before this was switched on` };
}
