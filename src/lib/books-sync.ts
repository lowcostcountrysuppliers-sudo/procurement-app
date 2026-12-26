import "server-only";
import { audit } from "@/lib/audit";
import { CLAIM_FORGET, removeClaim, runClaims, type ClaimDriver } from "@/lib/claims-sync";
import { BooksError, programOf, type Program } from "@/lib/books";
import { db } from "@/lib/db";
import { markPaid } from "@/lib/invoices";
import { blockedTenantIds } from "@/lib/subscription";
import { quickbooks } from "@/lib/quickbooks-sync";
import { xeroProgram } from "@/lib/xero-sync";
import type { Prisma } from "@/generated/prisma/client";

// Keeps the accounting program in step with the invoices of a company:
// - ready invoices and credit notes are sent, once each;
// - one that is opened again, rejected or cancelled here is removed there, and sent again when it is ready again;
// - one that is paid there becomes paid here.
// Approved expense claims follow the same way, see claims-sync.ts.
// Every run starts from what is saved, so a run that was cut off is simply finished by the next one.

export const BOOKS_INCLUDE = { supplier: true, lines: { orderBy: { lineNo: "asc" }, include: { glAccount: true, po: { select: { number: true, lines: { select: { lineNo: true, taxRate: true, taxCode: { select: { kind: true } } } } } } } } } satisfies Prisma.InvoiceInclude;
export type BooksInvoice = Prisma.InvoiceGetPayload<{ include: typeof BOOKS_INCLUDE }>;
export type Sent = { id: string; tenantId: string; number: string | null; kind: string; booksId: string | null; booksFound: boolean };
export type Link = { program: Program; companyId: string; org: string; sendOn: boolean; readPaid: boolean; connectedAt: Date; listsAt: Date | null; lookedAt: Date | null; broken: boolean; invoices: boolean; expenses: boolean; page: (i: { kind: string; booksId: string }) => string };
// What each program does in its own way. "found": somebody had already typed the invoice there.
export type Driver = {
  program: Program;
  link(companyId: string): Promise<Link | null>; // null: not connected, or switched off
  companies(): Promise<string[]>;
  readLists(companyId: string): Promise<unknown>;
  looked(companyId: string): Promise<unknown>;
  send(companyId: string, inv: BooksInvoice): Promise<{ id: string; found: boolean; as?: string; file?: () => Promise<unknown> }>;
  state(companyId: string, inv: { kind: string; booksId: string | null }): Promise<"gone" | "open" | "paid">; // paid: completely or in part
  remove(companyId: string, inv: Sent): Promise<unknown>;
  paid(link: Link, open: { kind: string; booksId: string }[]): Promise<{ booksId: string; on: Date | "gone" }[]>;
  claims: ClaimDriver;
};
const DRIVERS: Driver[] = [xeroProgram, quickbooks];
async function find(companyId: string) {
  for (const driver of DRIVERS) { const link = await driver.link(companyId); if (link) return { driver, link }; }
  return null;
}
// For the pages; null when this company uses no accounting program.
export const shownLink = async (companyId: string) => (await find(companyId))?.link ?? null;

const PER_RUN = 12; // new invoices per run: Xero allows 60 calls a minute, and one invoice needs about 5
const DONE = ["READY", "PAID"] as const, NOT_THERE = { booksId: null, booksOrg: null, booksFor: null, booksFound: false };
const auditKey = (p: Program) => p.toLowerCase();
const note = (p: Program, inv: Sent | BooksInvoice, action: string, details: Record<string, string> = {}) => audit({ tenantId: inv.tenantId, action: `invoice.${auditKey(p)}_${action}`, entityType: "Invoice", entityId: inv.id, details: { number: inv.number ?? "", ...details } });

async function sendOne({ driver, link }: { driver: Driver; link: Link }, inv: BooksInvoice) {
  const r = await driver.send(link.companyId, inv);
  if (r.found && (await db.invoice.count({ where: { companyId: link.companyId, booksId: r.id, booksOrg: link.org, id: { not: inv.id } } }))) throw new BooksError("refused", `${link.program} has only one bill with this number, and it belongs to another invoice here.`);
  await db.invoice.update({ where: { id: inv.id }, data: { booksId: r.id, booksOrg: link.org, booksFor: inv.checkedAt, booksFound: r.found, booksError: null } });
  await note(link.program, inv, r.found ? "found" : "sent", r.as ? { as: r.as } : {});
  if (!r.file) return;
  try { await r.file(); } catch (e) {
    if (!(e instanceof BooksError)) throw e;
    await note(link.program, inv, "no_file", { why: e.message });
  }
}
async function removeOne({ driver, link }: { driver: Driver; link: Link }, inv: Sent) {
  if (!inv.booksFound) {
    const state = await driver.state(link.companyId, inv);
    if (state === "paid") throw new BooksError("refused", `It was changed here, but it is already paid in ${link.program}. Please correct it in ${link.program}.`);
    if (state === "open") { await driver.remove(link.companyId, inv); await note(link.program, inv, "removed"); }
  }
  await db.invoice.update({ where: { id: inv.id }, data: { ...NOT_THERE, booksAsked: true } });
}

type Result = { sent: number; paid: number; claims: number; problem?: string }; // claims: expense claims that are paid there
type Options = { look?: boolean; again?: string; claim?: string }; // again: an invoice, claim: an expense claim, for which somebody clicked

async function run(companyId: string, o: Options): Promise<Result> {
  const out: Result = { sent: 0, paid: 0, claims: 0 }, found = await find(companyId);
  if (!found) return { ...out, problem: "No accounting program is connected. A company admin connects it under Settings." };
  const { driver, link } = found, name = link.program, broken = `${name} no longer accepts the connection. A company admin connects it again under Settings, ${name}.`;
  if (link.broken) return { ...out, problem: broken };
  const mine = { companyId, booksOrg: link.org, booksId: { not: null } };
  // A problem that only somebody can solve is written on the invoice; anything else ends this run and is tried again later.
  const each = async (id: string, work: () => Promise<unknown>) => {
    try { await work(); return true; } catch (e) {
      if (!(e instanceof BooksError) || e.kind !== "refused") throw e;
      await db.invoice.update({ where: { id }, data: { booksError: e.message } });
      return false;
    }
  };
  try {
    if (!link.listsAt || (o.look && Date.now() - link.listsAt.getTime() > 86_400_000)) await driver.readLists(companyId);
    if (link.invoices) await invoices();
    if (link.expenses) { const r = await runClaims(found, o, PER_RUN); out.sent += r.sent; out.claims = r.paid; }
    if (o.look) await driver.looked(companyId);
  } catch (e) {
    if (!(e instanceof BooksError)) throw e;
    console.error(`${name}:`, e.message);
    out.problem = e.kind === "broken" ? broken : `${name} does not answer right now. The app tries again by itself.`;
  }
  return out;

  async function invoices() {
    if (o.again) {
      const inv = await db.invoice.findFirst({ where: { ...mine, id: o.again } });
      if (inv && (await driver.state(companyId, inv)) === "gone") await db.invoice.update({ where: { id: inv.id }, data: NOT_THERE });
    }
    const changed = await db.invoice.findMany({ where: { ...mine, booksError: null, OR: [{ status: { notIn: [...DONE] } }, { NOT: { booksFor: { equals: db.invoice.fields.checkedAt } } }] }, take: 30 });
    for (const inv of changed) await each(inv.id, () => removeOne({ driver, link }, inv));

    const waiting = await db.invoice.findMany({
      where: { companyId, status: { in: [...DONE] }, booksId: null, booksError: null, supplierId: { not: null }, ...(link.sendOn ? { OR: [{ booksAsked: true }, { readyAt: { gte: link.connectedAt } }] } : { booksAsked: true }) },
      include: BOOKS_INCLUDE, orderBy: { readyAt: "asc" }, take: PER_RUN,
    });
    for (const inv of waiting) if (await each(inv.id, () => sendOne({ driver, link }, inv))) out.sent++;

    if (o.look) {
      const open = link.readPaid ? await db.invoice.findMany({ where: { ...mine, status: "READY", booksError: null }, select: { id: true, kind: true, booksId: true } }) : [];
      if (open.length) for (const p of await driver.paid(link, open.map((i) => ({ kind: i.kind, booksId: i.booksId! })))) {
        const inv = open.find((i) => i.booksId === p.booksId);
        if (!inv) continue;
        if (p.on === "gone") await db.invoice.update({ where: { id: inv.id }, data: { booksError: `It was deleted in ${name}. Try again sends it once more.` } });
        else if (await markPaid(inv.id, companyId, p.on, null, auditKey(name))) out.paid++;
      }
    }
  }
}

// One run at a time per company. The page code and the timer are separate bundles, so the list lives on globalThis.
const running = ((globalThis as { booksRuns?: Map<string, Promise<unknown>> }).booksRuns ??= new Map());
async function inTurn<T>(companyId: string, work: () => Promise<T>): Promise<T> {
  const mine = (running.get(companyId) ?? Promise.resolve()).catch(() => {}).then(work);
  running.set(companyId, mine);
  try { return await mine; } finally { if (running.get(companyId) === mine) running.delete(companyId); }
}
export async function syncBooks(companyId: string, o: Options = {}): Promise<Result> {
  if (!companyId) return { sent: 0, paid: 0, claims: 0 };
  try { return await inTurn(companyId, () => run(companyId, o)); }
  catch (e) { console.error("Accounting run failed:", e instanceof Error ? e.message : e); return { sent: 0, paid: 0, claims: 0, problem: "Something went wrong with the accounting program. The app tries again by itself." }; }
}

// Timer: sends what is waiting every few minutes, and looks once an hour what is paid.
export async function runBooks() {
  const blocked = new Set(await blockedTenantIds()), sum = { sent: 0, paid: 0 };
  const ids = [...new Set((await Promise.all(DRIVERS.map((d) => d.companies()))).flat())];
  for (const c of await db.company.findMany({ where: { id: { in: ids } }, select: { id: true, tenantId: true } })) {
    if (blocked.has(c.tenantId)) continue;
    const link = await shownLink(c.id);
    if (!link || link.broken) continue;
    const r = await syncBooks(c.id, { look: !link.lookedAt || Date.now() - link.lookedAt.getTime() > 55 * 60_000 });
    sum.sent += r.sent; sum.paid += r.paid + r.claims;
  }
  return sum;
}

// Before an invoice is corrected, cancelled or decided again: null, or why that is not possible.
export async function booksBlockChange(inv: { companyId: string; kind: string; booksId: string | null; booksOrg: string | null }) {
  const found = inv.booksId ? await find(inv.companyId) : null;
  if (!found || found.link.broken || found.link.org !== inv.booksOrg) return null;
  const name = found.link.program;
  try {
    return (await found.driver.state(inv.companyId, inv)) === "paid" ? `This is already paid in ${name}, completely or in part, so it cannot be changed here any more.` : null;
  } catch (e) {
    if (!(e instanceof BooksError)) throw e;
    return e.kind === "broken" ? null : `${name} does not answer right now, so the app cannot see if it is already paid. Please try again in a few minutes.`;
  }
}

// Before Finance sends an approved claim back: takes it out of the program, then does the change. The answer: null, or why that is not possible.
export async function takeClaimBack(companyId: string, claimId: string, change: (data: typeof CLAIM_FORGET) => Promise<string | null>): Promise<string | null> {
  return inTurn(companyId, async () => {
    const found = await find(companyId), there = await db.expenseClaim.count({ where: { id: claimId, booksOrg: found?.link.org ?? "", OR: [{ booksId: { not: null } }, { expenses: { some: { booksId: { not: null } } } }] } });
    if (found && there) {
      const name = found.link.program;
      if (found.link.broken) return `${name} no longer accepts the connection, so the app cannot remove the claim there. A company admin connects it again under Settings, ${name}.`;
      try { await removeClaim(found, claimId); } catch (e) {
        if (!(e instanceof BooksError)) throw e;
        return e.kind === "refused" ? e.message : `${name} does not answer right now, so the app cannot remove the claim there. Please try again in a few minutes.`;
      }
    }
    const wrong = await change(CLAIM_FORGET);
    if (!wrong) await db.expense.updateMany({ where: { claimId }, data: { booksId: null } });
    return wrong;
  });
}

// ---------- What people see ----------

export type BooksState = { program: Program; state: "in" | "sending" | "error" | "old"; text: string; url?: string };
export function booksState(link: Link, i: { status: string; kind: string; booksId: string | null; booksOrg: string | null; booksError: string | null; booksAsked: boolean; readyAt: Date | null }): BooksState | null {
  const program = link.program, url = i.booksId && i.booksOrg === link.org ? link.page({ kind: i.kind, booksId: i.booksId }) : undefined;
  if (i.booksError) return { program, state: "error", text: i.booksError, url };
  if (url) return { program, state: "in", text: `In ${program}`, url };
  if (!["READY", "PAID"].includes(i.status)) return null;
  return i.booksAsked || (link.sendOn && i.readyAt && i.readyAt >= link.connectedAt) ? { program, state: "sending", text: "Being sent" } : { program, state: "old", text: link.sendOn ? `From before ${program} was connected` : "Not sent" };
}
export const seenIn = (i: { booksId: string | null; booksOrg: string | null }) => (i.booksId ? `, seen in ${programOf(i.booksOrg)}` : "");
