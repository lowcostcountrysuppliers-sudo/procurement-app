import "server-only";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { cancelOpenTasks, latestRound, myPendingTasks, otherDeciders, startApproval, type ChainStep } from "@/lib/approvals";
import { hasPermission, requireUser, type CurrentUser } from "@/lib/auth";
import { compare, keepDecision, outcome, type Check, type Decision, type Judged, type Rules } from "@/lib/invoice-match";
import { moduleOn } from "@/lib/modules";
import { formatMoney, toCompanyCurrency } from "@/lib/po";
import { loadConverter } from "@/lib/rates";
import { arrivedOf, closeIfDone, lineKey, needsReceipt } from "@/lib/receipts";
import { buyersOf } from "@/lib/requests";
import type { ApprovalDocType, InvoiceApproval, InvoiceSettings, InvoiceStatus, Prisma } from "@/generated/prisma/client";

// ---------- Who may see and do what ----------

export const invoicesOn = (u: CurrentUser) => moduleOn(u.tenant, "invoices") && u.memberships.length > 0;
// Finance uploads, sees everything, pays and sets the rules. The company admin sees everything and can decide for a buyer who is away,
// and does Finance's work only while nobody has the Finance role. Buyers see the invoices of their own orders, managers those sent to them.
export async function invoiceAccess(user: CurrentUser) {
  const has = (key: string) => user.memberships.find((m) => m.role.key === key);
  const home = has("finance") ?? has("admin") ?? user.memberships[0];
  const isFinance = home?.role.key === "finance", admin = home?.role.key === "admin", companyId = home?.companyId ?? "";
  const finance = isFinance || (admin && !(await db.membership.count({ where: { companyId, role: { key: "finance" }, user: { isActive: true } } })));
  return { companyId, company: home?.company, finance, admin, viewAll: isFinance || admin, buyer: hasPermission(user, "po.manage") };
}
export type InvoiceAccess = Awaited<ReturnType<typeof invoiceAccess>>;

// The menu item: also for managers of buyers, who decide about larger differences.
export const canSeeInvoices = async (u: CurrentUser) => {
  if (!invoicesOn(u)) return false;
  if (hasPermission(u, "po.manage") || u.memberships.some((m) => ["finance", "admin", "manager", "director", "approver"].includes(m.role.key))) return true;
  return (await myInvoiceIds(u)).length > 0;
};
export async function requireInvoices(need?: "finance") {
  const user = await requireUser();
  if (!(await canSeeInvoices(user))) redirect("/dashboard");
  const access = await invoiceAccess(user);
  if (need && !access[need]) redirect("/invoices");
  return { user, access, company: access.company! };
}

// Invoices that were sent to this person for a decision.
async function myInvoiceIds(u: CurrentUser) {
  const tasks = await db.approvalTask.findMany({ where: { tenantId: u.tenantId, docType: "INVOICE", OR: [{ userId: u.id }, { decidedById: u.id }, { roleId: { in: u.memberships.map((m) => m.roleId) } }] }, select: { docId: true } });
  return [...new Set(tasks.map((t) => t.docId))];
}
export async function invoiceWhere(user: CurrentUser, access: InvoiceAccess): Promise<Prisma.InvoiceWhereInput> {
  if (access.viewAll) return { tenantId: user.tenantId, companyId: access.companyId };
  const own: Prisma.InvoiceWhereInput = { lines: { some: { po: { is: { buyerId: user.id } } } } };
  return { tenantId: user.tenantId, companyId: { in: user.memberships.map((m) => m.companyId) }, status: { not: "DRAFT" }, OR: [{ id: { in: await myInvoiceIds(user) } }, ...(access.buyer ? [own, { creditFor: { is: own } }] : [])] };
}

// ---------- Settings, created with the defaults the first time ----------

export async function invoiceSettings(companyId: string): Promise<InvoiceSettings> {
  const found = await db.invoiceSettings.findUnique({ where: { companyId } });
  if (found) return found;
  const { currencyCode } = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { currencyCode: true } });
  // The starting limits are meant in euro. Other currencies get about the same value, as a round number.
  const local = async (eur: number) => {
    if (["EUR", "GBP", "USD"].includes(currencyCode)) return eur;
    const v = (await toCompanyCurrency(eur, "EUR", currencyCode)) ?? eur, ten = 10 ** Math.floor(Math.log10(v));
    return Math.max(1, Math.round(v / ten) * ten);
  };
  await db.invoiceSettings.createMany({ data: [{ companyId, priceMax: await local(20), rounding: await local(1), buyerMax: await local(100) }], skipDuplicates: true });
  return db.invoiceSettings.findUniqueOrThrow({ where: { companyId } });
}
// The limits in the currency of an invoice. Without an exchange rate every difference counts.
export async function rulesFor(s: InvoiceSettings, company: string, currency: string): Promise<Rules & { buyerMax: number }> {
  const into = async (v: unknown) => (await toCompanyCurrency(Number(v), company, currency)) ?? 0;
  return { pricePct: Number(s.pricePct), qtyPct: Number(s.qtyPct), priceMax: await into(s.priceMax), rounding: await into(s.rounding), buyerMax: await into(s.buyerMax) };
}

// ---------- The comparison ----------

export const INVOICE_INCLUDE = {
  supplier: { select: { id: true, name: true, number: true, email: true, iban: true } }, company: { select: { id: true, name: true, currencyCode: true, countryCode: true } },
  lines: { orderBy: { lineNo: "asc" }, include: { po: { select: { id: true, number: true, buyerId: true, supplierId: true, currencyCode: true, buyer: { select: { id: true, name: true, email: true, isActive: true, managerId: true } } } } } },
} satisfies Prisma.InvoiceInclude;
export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;
export type Line = InvoiceRow["lines"][number];

// Lines of the same order line belong together: they are compared and decided as one.
export const groupKey = (l: { id: string; poId: string | null; poLineNo: number | null }) => (l.poId && l.poLineNo ? lineKey(l.poId, l.poLineNo) : l.id);
export const groupsOf = <L extends { id: string; poId: string | null; poLineNo: number | null }>(lines: L[]) => [...Map.groupBy(lines, groupKey)].map(([key, lines]) => ({ key, lines, first: lines[0] }));
export const checkOf = (l: { check: unknown }) => l.check as Check | null;
export const poNumbers = (i: { withoutPo: boolean; lines: { po: { number: string } | null }[] }) => [...new Set(i.lines.flatMap((l) => l.po?.number ?? []))];

const COUNTS = { notIn: ["DRAFT", "CANCELLED", "REJECTED"] } satisfies Prisma.EnumInvoiceStatusFilter;
const lock = (tx: Prisma.TransactionClient, companyId: string) => tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext(${`invoice:${companyId}`}))) x`;

// Compares an invoice again and moves it to its next status. Called when Finance has checked the data, when goods arrive, when
// somebody decides and when a credit note comes. Paid and cancelled invoices never change here; a ready one only when asked.
export async function recheck(id: string, opts: { ready?: boolean } = {}): Promise<{ from: InvoiceStatus; to: InvoiceStatus } | null> {
  const head = await db.invoice.findUniqueOrThrow({ where: { id }, select: { companyId: true, company: { select: { currencyCode: true } }, currencyCode: true } });
  const settings = await invoiceSettings(head.companyId), rules = await rulesFor(settings, head.company.currencyCode, head.currencyCode);
  const result = await db.$transaction(async (tx) => {
    await lock(tx, head.companyId);
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { ...INVOICE_INCLUDE, credits: { where: { status: COUNTS } } } });
    if (["DRAFT", "PAID", "CANCELLED", "REJECTED"].includes(inv.status) || (inv.status === "READY" && !opts.ready) || inv.kind === "CREDIT_NOTE" || inv.withoutPo) return null;
    const poIds = [...new Set(inv.lines.flatMap((l) => l.poId ?? []))];
    const [pos, earlier] = await Promise.all([
      tx.purchaseOrder.findMany({ where: { id: { in: poIds } }, include: { lines: true } }),
      tx.invoiceLine.findMany({ where: { poId: { in: poIds }, invoice: { id: { not: id }, kind: "INVOICE", status: COUNTS, checkedAt: { lt: inv.checkedAt! } } }, select: { poId: true, poLineNo: true, quantity: true, creditedQty: true } }),
    ]);
    const arrived = await arrivedOf(pos.flatMap((p) => p.lines.map((l) => ({ ...l, poId: p.id }))), tx);
    const judged: (Judged & { lines: Line[] })[] = groupsOf(inv.lines).map(({ lines, first }) => {
      const po = pos.find((p) => p.id === first.poId), pl = po?.lines.find((l) => l.lineNo === first.poLineNo), a = pl && arrived.get(lineKey(po!.id, pl.lineNo));
      const check = compare(lines.map((l) => ({ qty: Number(l.quantity), net: Number(l.lineTotal), uom: l.uom })), po && pl && a ? {
        ordered: Number(pl.quantity), price: Number(pl.unitPrice), uom: pl.uom, good: a.good, damaged: a.damaged, needsReceipt: needsReceipt(settings, pl.uom), nothingMore: !!po.noMoreAt,
        before: earlier.filter((e) => e.poId === po.id && e.poLineNo === pl.lineNo).reduce((s, e) => s + Number(e.quantity) - Number(e.creditedQty), 0),
      } : null, rules);
      if (lines.length > 1) check.with = lines.map((l) => l.lineNo);
      const decidedDiff = Number(first.decidedDiff ?? 0);
      return { lines, check, decision: keepDecision(checkOf(first), check, first.decision as Decision | null, decidedDiff), decidedDiff };
    });
    const credited = inv.credits.reduce((a, c) => a + Number(c.net ?? 0), 0);
    const out = outcome(judged, { buyerMax: rules.buyerMax, approvedDiff: Number(inv.approvedDiff), credited, rounding: rules.rounding });
    const enough = out.wanted > 0 && credited >= out.wanted - rules.rounding - 0.004;
    for (const j of judged) for (const [n, l] of j.lines.entries()) {
      const creditedQty = enough && j.decision === "REJECT" && n === 0 ? (j.check.state === "OK" ? j.check.qty : j.check.excess) : 0;
      await tx.invoiceLine.update({ where: { id: l.id }, data: { check: j.check as unknown as Prisma.InputJsonValue, creditedQty, ...(j.decision ? {} : { decision: null, decidedDiff: null, decidedById: null, decidedAt: null, reason: null }) } });
    }
    // The buyer lowers the price on the order when the invoice is cheaper.
    const cheaper = judged.filter((j) => j.check.lower && j.lines[0].poId);
    await tx.poPriceTask.deleteMany({ where: { invoiceId: id, doneAt: null, NOT: { OR: cheaper.map((j) => ({ poId: j.lines[0].poId!, poLineNo: j.lines[0].poLineNo! })) } } });
    for (const j of cheaper) {
      const { poId, poLineNo } = j.lines[0], data = { oldPrice: j.check.orderPrice!, newPrice: j.check.price };
      await tx.poPriceTask.upsert({ where: { invoiceId_poId_poLineNo: { invoiceId: id, poId: poId!, poLineNo: poLineNo! } }, create: { tenantId: inv.tenantId, companyId: inv.companyId, poId: poId!, poLineNo: poLineNo!, invoiceId: id, ...data }, update: {} });
    }
    await tx.invoice.update({ where: { id }, data: { status: out.status, difference: out.difference, readyAt: out.status === "READY" ? inv.readyAt ?? new Date() : null } });
    if (out.status === "IN_APPROVAL" && inv.status !== "IN_APPROVAL") {
      const by = judged.find((j) => j.decision === "ACCEPT" && j.check.state !== "OK")?.lines[0].decidedById;
      const buyer = by ? await tx.user.findUnique({ where: { id: by }, select: { id: true, managerId: true } }) : null;
      await startApproval(tx, { tenantId: inv.tenantId, companyId: inv.companyId, docType: "INVOICE", docId: id }, await approvalSteps(inv.companyId, settings.aboveBuyer, buyer?.managerId ?? null, buyer?.id));
    }
    return { from: inv.status, to: out.status as InvoiceStatus };
  }, { timeout: 30_000 });
  if (result && result.from === "IN_APPROVAL" && result.to !== "IN_APPROVAL") await cancelOpenTasks("INVOICE", id);
  return result;
}

// Invoices that are not finished for these orders, oldest first, so that earlier invoices take the goods first.
export async function openInvoicesOf(poIds: string[], ready = false) {
  return (await db.invoice.findMany({ where: { kind: "INVOICE", status: { in: ["DIFFERENCE", "WAITING_GOODS", "ON_HOLD", "WAITING_CREDIT", "IN_APPROVAL", ...(ready ? ["READY" as const] : [])] }, lines: { some: { poId: { in: poIds } } } }, orderBy: { checkedAt: "asc" }, select: { id: true } })).map((i) => i.id);
}

// The people who approve: the manager by name, Finance by role. Without them, the company admin.
export async function approvalSteps(companyId: string, mode: InvoiceApproval, managerId: string | null, self?: string): Promise<ChainStep[]> {
  const roles = await db.role.findMany({ where: { tenant: { companies: { some: { id: companyId } } }, key: { in: ["admin", "finance"] } }, include: { memberships: { where: { companyId, user: { isActive: true } }, select: { userId: true } } } });
  const admin = roles.find((r) => r.key === "admin"), finance = roles.find((r) => r.key === "finance"), out: ChainStep[] = [];
  const add = (s: Omit<ChainStep, "stepNo">) => { if (!out.some((x) => x.roleId === s.roleId && x.userId === s.userId)) out.push({ ...s, stepNo: out.length + 1 }); };
  const toAdmin = (why: string) => add({ label: `Company admin (${why})`, roleId: admin?.id ?? null, userId: null });
  if (mode !== "FINANCE") {
    const m = managerId && managerId !== self ? await db.membership.findFirst({ where: { companyId, userId: managerId, user: { isActive: true } }, include: { user: true } }) : null;
    if (m) add({ label: m.user.name, roleId: null, userId: m.userId }); else toAdmin("no own manager is set");
  }
  if (mode !== "MANAGER") { if (finance?.memberships.length) add({ label: "Any Finance", roleId: finance.id, userId: null }); else toAdmin("nobody has the Finance role"); }
  return out;
}

// ---------- Who decides about a difference ----------

type PoOf = NonNullable<Line["po"]>;
const mayFor = (u: CurrentUser, po: PoOf) => po.buyerId === u.id || (!po.buyer.isActive && hasPermission(u, "po.manage"));
// The buyer of the order. A line that is on no order belongs to all buyers of this invoice. The company admin can always decide.
export function canDecideLine(u: CurrentUser, access: InvoiceAccess, inv: InvoiceRow, l: Line) {
  if (access.admin && access.companyId === inv.companyId) return true;
  return (l.po ? [l.po] : inv.lines.flatMap((x) => x.po ?? [])).some((po) => mayFor(u, po));
}
export async function decidersOf(inv: InvoiceRow) {
  const open = groupsOf(inv.lines).filter((g) => checkOf(g.first)?.state === "DIFF" && !g.first.decision).map((g) => g.first);
  const pos = open.flatMap((l) => (l.po ? [l.po] : inv.lines.flatMap((x) => x.po ?? [])));
  const users = pos.filter((p) => p.buyer.isActive).map((p) => p.buyer);
  const found = users.length ? users : (await buyersOf(inv.companyId));
  return [...new Map(found.map((x) => [x.id, { id: x.id, name: x.name, email: x.email }])).values()];
}

// Is there something to do for this person? Used for "For me" and the dashboard.
export async function forMeWhere(user: CurrentUser, access: InvoiceAccess): Promise<Prisma.InvoiceWhereInput> {
  const tasks = (await myPendingTasks(user)).filter((t) => t.docType === "INVOICE").map((t) => t.docId);
  const mine = { lines: { some: { po: { is: { buyerId: user.id } } } } };
  return { OR: [
    { id: { in: tasks }, status: "IN_APPROVAL" },
    ...(access.finance ? [{ status: { in: ["DRAFT", "REJECTED"] as InvoiceStatus[] } }] : []),
    ...(access.buyer ? [{ AND: [mine, { OR: [{ status: { in: ["DIFFERENCE", "ON_HOLD"] as InvoiceStatus[] } }, { priceTasks: { some: { doneAt: null, po: { buyerId: user.id } } } }] }] }] : []),
  ] };
}

type OpenTask = { docType: ApprovalDocType; docId: string; id: string; companyId: string; roleId: string | null; userId: string | null; stepNo: number; status: string };
export async function pendingInvoiceDocs(user: CurrentUser, tasks: OpenTask[]) {
  const mine = tasks.filter((t) => t.docType === "INVOICE");
  const rows = mine.length ? await db.invoice.findMany({ where: { id: { in: mine.map((t) => t.docId) }, status: "IN_APPROVAL" }, include: { supplier: { select: { name: true } } }, orderBy: { checkedAt: "asc" } }) : [];
  const names = new Map((await db.user.findMany({ where: { id: { in: rows.map((r) => r.createdById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const keep = await Promise.all(rows.map(async (r) => r.createdById !== user.id || (await otherDeciders(mine.find((t) => t.docId === r.id)!, user.id)) === 0));
  return rows.filter((_, i) => keep[i]).map((r) => ({ id: r.id, docType: "INVOICE" as const, href: `/invoices/${r.id}`, label: r.number ?? "Invoice", kind: "Invoice", supplier: r.supplier?.name ?? r.supplierName ?? "", by: names.get(r.createdById) ?? "", amount: formatMoney(r.total ?? 0, r.currencyCode), submitted: r.checkedAt }));
}

// "With Tom Fischer, buyer": the second line under the status.
export async function withWhom(inv: InvoiceRow): Promise<string> {
  switch (inv.status) {
    case "DRAFT": return inv.reading === "READING" ? "The app is reading it" : "Finance checks what was read";
    case "DIFFERENCE": return `With ${(await decidersOf(inv)).map((d) => d.name).join(", ")}, buyer`;
    case "WAITING_GOODS": return "Checked again when they arrive";
    case "ON_HOLD": return inv.lines.find((l) => l.decision === "HOLD" && l.reason)?.reason ?? "The buyer checks it";
    case "WAITING_CREDIT": return "The supplier was asked";
    case "IN_APPROVAL": { const t = (await latestRound("INVOICE", inv.id)).find((x) => x.status === "PENDING"); return t ? `With ${t.label}` : ""; }
    case "REJECTED": return "Finance corrects or cancels it";
    case "READY": return inv.dueOn && inv.dueOn < new Date(Date.now() - 86_400_000) ? "Late" : inv.withoutPo ? "Approved" : "Ready to pay";
    default: return "";
  }
}
export const statusText = (i: { status: InvoiceStatus; kind: string; difference: unknown; currencyCode: string; withoutPo: boolean; doubled?: boolean }) =>
  i.doubled ? "Possible double" : i.status === "DIFFERENCE" ? `Difference ${formatMoney(i.difference, i.currencyCode)}` : i.status === "READY" && i.kind === "CREDIT_NOTE" ? "Credit note" : i.status === "READY" && !i.withoutPo ? "All matches" : null;

export async function doubleOf(i: { id: string; companyId: string; supplierId: string | null; numberKey: string | null; kind: "INVOICE" | "CREDIT_NOTE"; notDouble: boolean }) {
  if (!i.supplierId || !i.numberKey || i.notDouble) return null;
  return db.invoice.findFirst({ where: { companyId: i.companyId, supplierId: i.supplierId, numberKey: i.numberKey, kind: i.kind, id: { not: i.id }, status: { notIn: ["CANCELLED"] } }, orderBy: { createdAt: "asc" }, select: { id: true, number: true, status: true, createdAt: true, total: true, currencyCode: true } });
}

export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
export const signed = (i: { kind: string }, v: unknown) => (i.kind === "CREDIT_NOTE" ? -1 : 1) * Number(v ?? 0);

export async function log(user: { id: string; tenantId: string }, inv: { id: string; number: string | null }, action: string, details: Record<string, unknown> = {}) {
  await audit({ tenantId: user.tenantId, userId: user.id, action: `invoice.${action}`, entityType: "Invoice", entityId: inv.id, details: { number: inv.number ?? "", ...details } as never });
}

// Marks one ready invoice as paid. by: null when the accounting program says so. False when it was not ready any more.
export async function markPaid(id: string, companyId: string, on: Date, by: string | null, program = "") {
  const { count } = await db.invoice.updateMany({ where: { id, companyId, status: "READY" }, data: { status: "PAID", paidOn: on, paidById: by } });
  if (!count) return false;
  const inv = await db.invoice.findUniqueOrThrow({ where: { id }, include: { lines: true, creditFor: { include: { lines: true } } } });
  await audit({ tenantId: inv.tenantId, userId: by, action: by ? "invoice.paid" : `invoice.${program}_paid`, entityType: "Invoice", entityId: id, details: { number: inv.number ?? "", on: on.toISOString().slice(0, 10) } });
  for (const p of new Set([...inv.lines, ...(inv.creditFor?.lines ?? [])].flatMap((l) => l.poId ?? []))) await closeIfDone(p);
  return true;
}

// ---------- What was paid, per month and year (Finance only) ----------

// "2026" or "2026-12", from the address of the page.
export function paidPeriod(v: string | undefined) {
  const m = /^(20\d\d)(?:-(0[1-9]|1[0-2]))?$/.exec(v ?? "");
  if (!m) return null;
  const year = Number(m[1]), month = m[2] ? Number(m[2]) - 1 : null;
  return { year, month, where: { status: "PAID", paidOn: { gte: new Date(Date.UTC(year, month ?? 0, 1)), lt: new Date(Date.UTC(month === null ? year + 1 : year, month === null ? 0 : month + 1, 1)) } } satisfies Prisma.InvoiceWhereInput };
}
export async function paidTotals(companyId: string, currency: string) {
  const rows = await db.invoice.groupBy({ by: ["paidOn", "currencyCode", "kind"], where: { companyId, status: "PAID", paidOn: { not: null } }, _count: true, _sum: { net: true, total: true } });
  const convert = await loadConverter([currency, ...rows.map((r) => r.currencyCode)]), empty = () => ({ n: 0, net: 0, total: 0, missing: false });
  const years = new Map<number, ReturnType<typeof empty> & { year: number; months: ReturnType<typeof empty>[] }>();
  for (const r of rows) {
    const on = r.paidOn!, year = on.getUTCFullYear(), net = convert(signed(r, r._sum.net), r.currencyCode, currency, on), total = convert(signed(r, r._sum.total), r.currencyCode, currency, on);
    if (!years.has(year)) years.set(year, { year, ...empty(), months: Array.from({ length: 12 }, empty) });
    const y = years.get(year)!;
    for (const t of [y, y.months[on.getUTCMonth()]]) { t.n += r.kind === "INVOICE" ? r._count : 0; t.net += net ?? 0; t.total += total ?? 0; t.missing ||= net === null || total === null; }
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

// A bank account on the invoice that is not the one in Supplier Master, or that the invoice itself calls new. Payments use Supplier Master.
export function otherAccount(inv: { readValue: unknown; supplier: { iban: string | null } | null }) {
  const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, ""), saved = plain(inv.supplier?.iban ?? "");
  const value = inv.readValue as { ibans?: string[]; new_bank?: boolean } | null, read = (value?.ibans ?? []).map(plain).filter((x) => /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(x));
  return (saved && read.length && !read.includes(saved)) || (!saved && value?.new_bank) ? { read: read.join(", "), saved } : null;
}

// What was checked, for the payment list.
export function checkedText(i: InvoiceRow) {
  if (i.kind === "CREDIT_NOTE") return "Credit note";
  if (i.withoutPo) return "Approved";
  const g = groupsOf(i.lines).map((x) => x.first);
  if (g.some((l) => l.decision === "REJECT")) return "Credit note is here";
  return g.some((l) => l.decision === "ACCEPT" && checkOf(l)?.state !== "OK") ? "Difference accepted" : "Price and goods match";
}
