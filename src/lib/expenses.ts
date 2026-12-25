import "server-only";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { buildChain, canDecide, latestRound, otherDeciders, startApproval } from "@/lib/approvals";
import { today } from "@/lib/dates";
import { canShop } from "@/lib/catalog";
import { moduleOn } from "@/lib/modules";
import { formatMoney } from "@/lib/po";
import { loadConverter } from "@/lib/rates";
import { cents, fullDate, LIMIT_PER, longDate, paymentPlan, plural, readVat, sum, type LimitPer } from "@/lib/expense-rules";
import type { ApprovalDocType, ExpenseSettings, Prisma } from "@/generated/prisma/client";

const DAY = 86_400_000;

// ---------- Who may see and do what ----------

// Everyone has their own expenses. Finance checks, pays, exports and sets the rules. The company admin sees all sent
// claims, but not the Finance settings: only when nobody has the Finance role does the admin do Finance's work.
export async function expenseAccess(user: CurrentUser) {
  const has = (key: string) => user.memberships.find((m) => m.role.key === key);
  const home = has("finance") ?? has("admin") ?? user.memberships[0];
  const isFinance = home?.role.key === "finance", isAdmin = home?.role.key === "admin";
  const finance = isFinance || (isAdmin && !(await db.membership.count({ where: { companyId: home.companyId, role: { key: "finance" }, user: { isActive: true } } })));
  return { companyId: home?.companyId ?? "", company: home?.company, departmentId: home?.departmentId ?? null, finance, viewAll: isFinance || isAdmin };
}
export type ExpenseAccess = Awaited<ReturnType<typeof expenseAccess>>;
export const expensesOn = (user: CurrentUser) => moduleOn(user.tenant, "expenses") && user.memberships.length > 0;

// Every expense page starts here.
export async function requireExpenses(need?: "finance" | "viewAll") {
  const user = await requireUser();
  if (!expensesOn(user)) redirect("/dashboard");
  const access = await expenseAccess(user);
  if (need && !access[need]) redirect("/expenses");
  return { user, access, company: access.company!, settings: await expenseSettings(access.companyId) };
}

type OwnedDoc = { id: string; userId: string; companyId: string; status: string };
// The owner, Finance and the company admin (once sent) and the people who approve it (once sent).
export async function canSeeDoc(user: CurrentUser, access: ExpenseAccess, docType: ApprovalDocType, doc: OwnedDoc) {
  if (doc.userId === user.id) return true;
  if (doc.status === "DRAFT") return false;
  if (access.viewAll && access.companyId === doc.companyId) return true;
  return (await latestRound(docType, doc.id)).some((t) => canDecide(user, t));
}

// ---------- Settings, created with the defaults the first time ----------

const RATE: Record<string, { rate: number; unit: string }> = { EUR: { rate: 0.3, unit: "km" }, GBP: { rate: 0.55, unit: "mile" }, USD: { rate: 0.76, unit: "mile" } };
const LIMITS_IN = ["EUR", "GBP", "USD"]; // the starting limits only make sense in these currencies
const TYPES: { name: string; limit?: number; per?: LimitPer; guests?: boolean; car?: boolean }[] = [
  { name: "Hotel", limit: 150, per: "NIGHT" }, { name: "Meal on a trip", limit: 40, per: "DAY" }, { name: "Meal with a customer", limit: 60, per: "PERSON", guests: true },
  { name: "Train and bus" }, { name: "Flight" }, { name: "Taxi" }, { name: "Parking and tolls" }, { name: "Fuel and rental car" },
  { name: "Office supplies", limit: 100, per: "EXPENSE" }, { name: "Other" }, { name: "Own car", car: true },
];

export async function expenseSettings(companyId: string): Promise<ExpenseSettings> {
  const found = await db.expenseSettings.findUnique({ where: { companyId } });
  if (found) return found;
  const { currencyCode } = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { currencyCode: true } });
  const car = RATE[currencyCode] ?? { rate: 0, unit: "km" };
  await db.$transaction([
    db.expenseType.createMany({
      data: TYPES.map((t, i) => ({ companyId, name: t.name, limitAmount: LIMITS_IN.includes(currencyCode) ? t.limit ?? null : null, limitPer: t.per ?? "EXPENSE", needsGuests: !!t.guests, isDistance: !!t.car, sortOrder: i })),
      skipDuplicates: true,
    }),
    db.expenseSettings.createMany({ data: [{ companyId, distanceRate: car.rate, distanceUnit: car.unit }], skipDuplicates: true }),
  ]);
  return db.expenseSettings.findUniqueOrThrow({ where: { companyId } });
}

// ---------- Checks: the person sees every problem before sending ----------

export const EXPENSE_INCLUDE = {
  type: true, costCentre: true,
  trip: { select: { id: true, number: true, title: true, status: true, estimate: true } },
  file: { select: { fileName: true, mime: true, size: true, hash: true } },
} satisfies Prisma.ExpenseInclude;
export type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof EXPENSE_INCLUDE }>;
// stop: must be fixed before sending. warn: may be sent, the approver sees it.
export type Problem = { level: "stop" | "warn"; text: string };
export type Checked = { problems: Problem[]; total: number | null; vat: number; over: number };

export const stuckReading = (e: { reading: string; updatedAt: Date }) => e.reading === "READING" && Date.now() - e.updatedAt.getTime() > 4 * 60_000;

const FIELD: Record<string, string> = { merchant: "shop", amount: "amount", currencyCode: "currency", spentOn: "date", vat: "VAT", typeId: "type" };
export const needsTripApproval = (s: ExpenseSettings, estimate: number) => s.tripApproval && (Number(s.tripApprovalAbove) === 0 || estimate > Number(s.tripApprovalAbove));

// Checks a person's expenses together, because limits per day and duplicates depend on their other expenses.
export async function checkExpenses(rows: ExpenseRow[], s: ExpenseSettings, currency: string): Promise<Map<string, Checked>> {
  const out = new Map<string, Checked>();
  if (!rows.length) return out;
  const dated = rows.filter((r) => r.amount && r.spentOn);
  const dates = [...new Set(dated.map((r) => r.spentOn!.getTime()))].map((t) => new Date(t));
  const hashes = rows.flatMap((r) => (r.file ? [r.file.hash] : []));
  const others = await db.expense.findMany({
    where: {
      companyId: rows[0].companyId,
      OR: [...(dates.length ? [{ spentOn: { in: dates } }] : []), ...(hashes.length ? [{ file: { hash: { in: hashes } } }] : [])],
      // Colleagues' expenses count once they were sent.
      AND: [{ OR: [{ userId: { in: [...new Set(rows.map((r) => r.userId))] } }, { claim: { status: { not: "DRAFT" } } }] }],
    },
    select: { id: true, userId: true, amount: true, privateAmount: true, currencyCode: true, spentOn: true, merchant: true, typeId: true, createdAt: true, distance: true, fromPlace: true, toPlace: true, file: { select: { hash: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const convert = await loadConverter([currency, ...rows.map((r) => r.currencyCode), ...others.map((r) => r.currencyCode)]);
  const now = today().getTime(), show = (v: number) => formatMoney(v, currency);
  for (const e of rows) {
    const problems: Problem[] = [], stop = (text: string) => problems.push({ level: "stop", text }), warn = (text: string) => problems.push({ level: "warn", text });
    const done = (total: number | null, vat = 0, over = 0) => out.set(e.id, { problems, total, vat, over });
    if (e.reading === "READING" && !stuckReading(e)) { stop("The receipt is being read"); done(null); continue; }
    const car = !!e.type?.isDistance, amount = e.amount === null ? null : Number(e.amount), own = amount === null ? 0 : cents(amount - Number(e.privateAmount));
    const missing = [amount === null && "amount", !e.spentOn && "date", !e.type && "type", !car && !e.merchant && "shop"].filter(Boolean);
    if (missing.length) stop(`Fill in: ${missing.join(", ")}`);
    const unsure = e.unsure.filter((f) => !missing.includes(FIELD[f]));
    // What decides about the money must be checked before sending. An unsure VAT or type is only a warning, which the approver sees too.
    const names = (list: string[]) => list.map((f) => FIELD[f] ?? f).join(", "), soft = unsure.filter((f) => f === "vat" || f === "typeId") as string[], hard = unsure.filter((f) => !soft.includes(f));
    if (hard.length) stop(`Not sure about the ${names(hard)}, please check`);
    if (soft.length) warn(`Not sure about the ${names(soft)}`);
    if (e.spentOn && e.spentOn.getTime() > now + DAY) stop("The date is in the future");
    if (e.type && !e.type.isActive) stop(`"${e.type.name}" is no longer used, choose another type`);
    if (e.type?.needsGuests && !e.guests) stop("Write who was there and why");
    if (amount === null || !e.spentOn) { done(null); continue; }

    const factor = convert(1, e.currencyCode, currency, e.spentOn);
    if (factor === null) { stop(`There is no exchange rate for ${e.currencyCode} yet. Enter the amount in ${currency}`); done(null); continue; }
    const total = cents(own * factor), vat = amount ? cents(sum(readVat(e.vat).map((v) => v.amount)) * factor * (own / amount)) : 0;

    const explain = e.reason ? `: "${e.reason}"` : "";
    if (!car && !e.file && (Number(s.receiptFrom) === 0 || total >= Number(s.receiptFrom))) {
      if (e.reason) warn(`No receipt${explain}`); else stop("Add the receipt, or write why there is none");
    }
    let over = 0;
    const limit = e.type?.limitAmount == null ? null : Number(e.type.limitAmount);
    if (limit !== null && e.type) {
      if (e.type.limitPer === "DAY") {
        // Earlier expenses of the same day use the limit first.
        let used = 0;
        for (const o of others) {
          if (o.id === e.id) break;
          if (o.userId === e.userId && o.typeId === e.typeId && o.amount && o.spentOn?.getTime() === e.spentOn.getTime()) used += convert(Number(o.amount) - Number(o.privateAmount), o.currencyCode, currency, o.spentOn) ?? 0;
        }
        over = cents(Math.min(total, Math.max(0, used + total - limit)));
      } else over = cents(Math.max(0, total - limit * (e.type.limitPer === "EXPENSE" ? 1 : e.units)));
      if (over > 0) {
        const text = `${show(over)} over the limit (${e.type.name}: ${show(limit)} ${LIMIT_PER.find((l) => l.key === e.type!.limitPer)!.label})`;
        if (!s.allowOverLimit) stop(`${text}. Your company does not pay above the limit: enter the rest as private part`);
        else if (e.reason) warn(`${text}${explain}`); else stop(`${text}, write why`);
      }
    }
    const same = others.filter((o) => o.id !== e.id && (
      (e.file && o.file?.hash === e.file.hash) ||
      (o.spentOn?.getTime() === e.spentOn!.getTime() && Number(o.amount) === amount && o.currencyCode === e.currencyCode &&
        (o.userId === e.userId ? !car || (o.fromPlace === e.fromPlace && o.toPlace === e.toPlace) : !car && !!e.merchant && o.merchant?.toLowerCase() === e.merchant.toLowerCase()))));
    const mine = same.find((o) => o.userId === e.userId);
    if (mine) warn(`Looks like a duplicate: you have another expense of ${formatMoney(amount, e.currencyCode)}${mine.spentOn ? ` on ${longDate(mine.spentOn)}` : ""}${mine.merchant ? ` (${mine.merchant})` : ""}`);
    else if (same.length) warn("Looks like a duplicate: a colleague already sent an expense with the same receipt or the same shop, date and amount");
    const age = Math.floor((now - e.spentOn.getTime()) / DAY);
    if (s.oldReceiptDays > 0 && age > s.oldReceiptDays) warn(`Old receipt: ${age} days`);
    if (e.trip && needsTripApproval(s, Number(e.trip.estimate)) && e.trip.status !== "APPROVED") warn(`Trip ${e.trip.number} is not approved`);
    done(total, vat, over);
  }
  return out;
}

export const canSend = (c: Checked | undefined) => !!c && c.total !== null && !c.problems.some((p) => p.level === "stop");

// ---------- Money in advance ----------

export type AdvancePart = { tripId: string; amount: number };
export const readAdvances = (v: unknown): AdvancePart[] => (Array.isArray(v) ? (v as AdvancePart[]) : []);

// What is still open of a paid advance: not deducted from a claim and not given back.
export async function openAdvances(tripIds: string[], exceptClaimId?: string) {
  const trips = await db.expenseTrip.findMany({ where: { id: { in: tripIds }, advancePaidOn: { not: null } }, select: { id: true, number: true, userId: true, advanceAsked: true, advanceReturned: true } });
  if (!trips.length) return [];
  const claims = await db.expenseClaim.findMany({ where: { userId: { in: trips.map((t) => t.userId) }, status: { in: ["IN_APPROVAL", "APPROVED", "PAID"] }, id: { not: exceptClaimId }, advance: { gt: 0 } }, select: { advances: true } });
  const used = claims.flatMap((c) => readAdvances(c.advances));
  return trips.map((t) => ({ tripId: t.id, number: t.number, open: cents(Number(t.advanceAsked) - Number(t.advanceReturned) - sum(used.filter((u) => u.tripId === t.id).map((u) => u.amount))) }));
}

async function advanceFor(claimId: string, payable: number, tripIds: string[]) {
  let left = payable;
  const parts: AdvancePart[] = [];
  for (const a of await openAdvances(tripIds, claimId)) {
    const amount = cents(Math.min(left, a.open));
    if (amount > 0) { parts.push({ tripId: a.tripId, amount }); left = cents(left - amount); }
  }
  return { advances: parts, advance: sum(parts.map((p) => p.amount)) };
}

export const toPay = (c: { payable: unknown; advance: unknown }) => cents(Number(c.payable) - Number(c.advance));

// ---------- Sending ----------

export async function nextNumber(companyId: string, kind: "claim" | "trip") {
  const s = kind === "claim"
    ? await db.expenseSettings.update({ where: { companyId }, data: { nextClaimNumber: { increment: 1 } }, select: { nextClaimNumber: true } }).then((x) => x.nextClaimNumber)
    : await db.expenseSettings.update({ where: { companyId }, data: { nextTripNumber: { increment: 1 } }, select: { nextTripNumber: true } }).then((x) => x.nextTripNumber);
  return `${kind === "claim" ? "EXP" : "TRIP"}-${String(s - 1).padStart(6, "0")}`;
}

// Approved: fixes the payment date. A claim with nothing to pay back (company card only) is finished at once.
export async function finishApproval(claimId: string, auto = false) {
  const c = await db.expenseClaim.findUniqueOrThrow({ where: { id: claimId }, include: { expenses: { select: { tripId: true } } } });
  const now = new Date(), s = await expenseSettings(c.companyId);
  // An advance paid while the claim was waiting is deducted too.
  const adv = await advanceFor(c.id, Number(c.payable), c.expenses.flatMap((e) => (e.tripId ? [e.tripId] : [])));
  const pay = cents(Number(c.payable) - adv.advance), dueOn = paymentPlan(s, now).pay;
  return db.expenseClaim.update({ where: { id: claimId }, data: { status: pay > 0 ? "APPROVED" : "PAID", approvedAt: now, autoApproved: auto, dueOn: pay > 0 ? dueOn : null, paidOn: null, paidById: null, ...adv } });
}

export type SendResult = { error: string } | { claimId: string; msg: string; approved: boolean };

// Sends expenses for approval as one claim. claimId: a claim that was sent back or taken back.
export async function sendClaim(user: CurrentUser, access: ExpenseAccess, opts: { ids?: string[]; claimId?: string; title?: string }): Promise<SendResult> {
  const { companyId, company } = access, currency = company!.currencyCode;
  const s = await expenseSettings(companyId);
  const rows = await db.expense.findMany({
    where: { userId: user.id, companyId, ...(opts.claimId ? { claimId: opts.claimId, claim: { status: "DRAFT" } } : { id: { in: opts.ids ?? [] }, claimId: null }) },
    include: EXPENSE_INCLUDE, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }],
  });
  if (!rows.length) return { error: opts.claimId ? "This claim has no expenses. Add expenses on My expenses and send them there." : "Choose at least one expense." };
  if (rows.length > 100) return { error: "Send at most 100 expenses in one claim." };
  const checks = await checkExpenses(rows, s, currency);
  const bad = rows.find((r) => !canSend(checks.get(r.id)));
  if (bad) return { error: `Please fix first: ${bad.merchant ?? bad.type?.name ?? "one expense"}. ${checks.get(bad.id)!.problems.find((p) => p.level === "stop")?.text ?? "It cannot be sent yet"}.` };

  const total = sum(rows.map((r) => checks.get(r.id)!.total!));
  const payable = sum(rows.filter((r) => r.paidWith === "OWN").map((r) => checks.get(r.id)!.total!));
  const warnings = rows.some((r) => checks.get(r.id)!.problems.length);
  const auto = Number(s.noApprovalUpTo) > 0 && total <= Number(s.noApprovalUpTo) && !warnings;
  const tripIds = [...new Set(rows.flatMap((r) => (r.tripId ? [r.tripId] : [])))];
  const trip = rows.every((r) => r.tripId === rows[0].tripId) ? rows[0].trip : null;
  const month = rows[rows.length - 1].spentOn!.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const old = opts.claimId ? await db.expenseClaim.findUniqueOrThrow({ where: { id: opts.claimId } }) : null;
  const title = opts.title?.trim().slice(0, 120) || old?.title || trip?.title || `Expenses ${month}`;
  const chain = auto ? [] : await buildChain({
    companyId, docType: "EXPENSE", amount: total, departmentId: access.departmentId, categoryIds: rows.flatMap((r) => (r.type?.categoryId ? [r.type.categoryId] : [])),
    submitter: { id: user.id, managerId: user.managerId },
  });
  const number = old?.number ?? (await nextNumber(companyId, "claim"));
  const adv = await advanceFor(old?.id ?? "", payable, tripIds);
  const data = { title, departmentId: access.departmentId, currencyCode: currency, total, payable, ...adv, status: "IN_APPROVAL" as const, submittedAt: new Date(), approvedAt: null, dueOn: null, comment: null, autoApproved: false };
  const claimId = await db.$transaction(async (tx) => {
    let id = old?.id;
    if (id) {
      const { count } = await tx.expenseClaim.updateMany({ where: { id, status: "DRAFT" }, data });
      if (!count) return null;
    } else id = (await tx.expenseClaim.create({ data: { ...data, tenantId: user.tenantId, companyId, userId: user.id, number } })).id;
    for (const r of rows) {
      const c = checks.get(r.id)!;
      // Guards against a second click: an expense can only go into one claim.
      const { count } = await tx.expense.updateMany({ where: { id: r.id, claimId: old?.id ?? null }, data: { claimId: id, companyAmount: c.total, companyVat: c.vat, overLimit: c.over || null, warnings: c.problems.map((p) => p.text) } });
      if (!count) throw new Error("ALREADY_SENT");
    }
    if (!auto) await startApproval(tx, { tenantId: user.tenantId, companyId, docType: "EXPENSE", docId: id }, chain);
    return id;
  }).catch((e) => { if (e instanceof Error && e.message === "ALREADY_SENT") return null; throw e; });
  if (!claimId) return { error: "These expenses were already sent." };
  await audit({ tenantId: user.tenantId, userId: user.id, action: auto ? "expense.auto_approved" : "expense.submitted", entityType: "ExpenseClaim", entityId: claimId, details: { number, total, approvers: chain.map((c) => c.label) } });
  if (auto) {
    const c = await finishApproval(claimId, true);
    return { claimId, approved: true, msg: `Approved automatically, because it is a small claim without warnings.${c.dueOn ? ` You get ${formatMoney(toPay(c), currency)} on ${longDate(c.dueOn)}.` : ""}` };
  }
  return { claimId, approved: false, msg: `Sent for approval: ${[...new Set(chain.map((c) => c.label))].join(" → ")}.` };
}

// ---------- Lists for the Approvals page and the dashboard ----------

type OpenTask = { id: string; docType: ApprovalDocType; docId: string; companyId: string; roleId: string | null; userId: string | null; stepNo: number; status: string };
export async function pendingExpenseDocs(user: CurrentUser, tasks: OpenTask[]) {
  const ids = (t: ApprovalDocType) => tasks.filter((x) => x.docType === t).map((x) => x.docId);
  const [claims, trips] = await Promise.all([
    db.expenseClaim.findMany({ where: { id: { in: ids("EXPENSE") }, status: "IN_APPROVAL" }, include: { user: { select: { name: true } }, _count: { select: { expenses: true } } }, orderBy: { submittedAt: "asc" } }),
    db.expenseTrip.findMany({ where: { id: { in: ids("EXPENSE_TRIP") }, status: "IN_APPROVAL" }, include: { user: { select: { name: true } } }, orderBy: { submittedAt: "asc" } }),
  ]);
  const docs = [
    ...claims.map((c) => ({ id: c.id, docType: "EXPENSE" as const, href: `/expenses/claims/${c.id}`, label: c.number, kind: "Expenses", supplier: c.title, by: c.user.name, ownerId: c.userId, amount: formatMoney(c.total, c.currencyCode), submitted: c.submittedAt })),
    ...trips.map((t) => ({ id: t.id, docType: "EXPENSE_TRIP" as const, href: `/expenses/trips/${t.id}`, label: t.number, kind: "Trip", supplier: `${t.title}, ${fullDate(t.startsOn)}`, by: t.user.name, ownerId: t.userId, amount: formatMoney(t.estimate, t.currencyCode), submitted: t.submittedAt })),
  ];
  // The person's own claim is left out while somebody else can decide it.
  const keep = await Promise.all(docs.map(async (d) => d.ownerId !== user.id || (await otherDeciders(tasks.find((t) => t.docId === d.id)!, user.id)) === 0));
  return docs.filter((_, i) => keep[i]);
}

export const isSomeonesManager = async (user: CurrentUser) => (expensesOn(user) || canShop(user)) && (await db.user.count({ where: { managerId: user.id, isActive: true } })) > 0;

export const describe = (e: { merchant: string | null; type: { isDistance: boolean; name: string } | null; fromPlace: string | null; toPlace: string | null }) =>
  e.type?.isDistance ? `${e.fromPlace} → ${e.toPlace}` : e.merchant ?? "New receipt";
export const countText = (n: number) => plural(n, "expense");
