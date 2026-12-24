import "server-only";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { addMonths } from "@/lib/dates";
import { moduleOn } from "@/lib/modules";
import { loadConverter } from "@/lib/rates";
import { canManageSpend, loadSpend, spendCompanyIds, total, type Spend, type SpendLine } from "@/lib/spend";
import type { Prisma, SavingStep, SavingType } from "@/generated/prisma/client";

export const STEP_LABEL: Record<SavingStep, string> = { IDEA: "Idea", IN_PROGRESS: "In progress", AGREED: "Agreed", DONE: "Done", DROPPED: "Dropped" };
export const STEPS: SavingStep[] = ["IDEA", "IN_PROGRESS", "AGREED", "DONE"];
export const TYPE_LABEL: Record<SavingType, string> = { REDUCTION: "Cost reduction", AVOIDANCE: "Cost avoidance", CASH: "Better cash" };

// Company admins, finance, managers and directors see the savings of everybody. A buyer sees only their own.
const seesAll = (m: CurrentUser["memberships"][number]) => ["admin.settings", "finance.export"].some((p) => m.role.permissions.includes(p)) || ["manager", "director"].includes(m.role.key);
export const allSavingsCompanyIds = (u: CurrentUser) => [...new Set(u.memberships.filter(seesAll).map((m) => m.companyId))];
export const canViewSavings = (u: CurrentUser) => moduleOn(u.tenant, "spend") && (canManageSpend(u) || allSavingsCompanyIds(u).length > 0);
// Only the owner of a saving and the company admin change it. Finance, managers and directors only look.
export const canEditSaving = (u: CurrentUser, s: { ownerId: string }) => canManageSpend(u) && (s.ownerId === u.id || hasPermission(u, "admin.settings"));

const include = { owner: { select: { id: true, name: true } }, supplier: { select: { id: true, name: true } }, category: { select: { id: true, name: true } }, files: { select: { id: true, fileName: true, size: true, createdAt: true } } } satisfies Prisma.SavingInclude;
export type SavingRow = Prisma.SavingGetPayload<{ include: typeof include }>;
export const savingsWhere = (u: CurrentUser): Prisma.SavingWhereInput => ({ tenantId: u.tenantId, OR: [{ ownerId: u.id }, { companyId: { in: allSavingsCompanyIds(u) } }] });

export type Use = { line: SpendLine; paid: number; saved: number; tooDear: boolean }; // paid is a unit price in the currency of the saving, saved is in the shown currency
export type TrackedSaving = SavingRow & { year: number; auto: boolean; expectedShown: number; achievedShown: number | null; uses: Use[] };
export const isAgreed = (s: { step: SavingStep }) => s.step === "AGREED" || s.step === "DONE";
// Better cash is not a lower price, so it does not count for the savings target.
export const counts = (s: { type: SavingType }) => s.type !== "CASH";
export const savingYear = (s: { startsOn: Date | null; createdAt: Date }) => (s.startsOn ?? s.createdAt).getUTCFullYear();
// With an item number and both prices the achieved saving is calculated, unless an amount was entered by hand.
export const isAuto = (s: { itemNo: string | null; oldPrice: unknown; newPrice: unknown; achieved: unknown; type: SavingType }) => counts(s) && !!s.itemNo && s.oldPrice !== null && s.newPrice !== null && s.achieved === null;

const canOwnSavings = (u: { isActive: boolean; memberships: { role: { permissions: string[] } }[] }) => u.isActive && u.memberships.some((m) => m.role.permissions.includes("supplier.manage"));

// The purchases of everything this user may see savings of, and the savings themselves with what they achieved so far.
export async function loadSavings(user: CurrentUser, shownIn?: string) {
  const companyIds = [...new Set([...spendCompanyIds(user), ...allSavingsCompanyIds(user)])];
  const allIds = allSavingsCompanyIds(user);
  const [s, rows, targets, users] = await Promise.all([
    loadSpend(user, shownIn, companyIds),
    db.saving.findMany({ where: savingsWhere(user), include, orderBy: { createdAt: "desc" } }),
    db.savingTarget.findMany({ where: { tenantId: user.tenantId } }),
    allIds.length ? db.user.findMany({ where: { tenantId: user.tenantId, memberships: { some: { companyId: { in: allIds } } } }, select: { id: true, name: true, isActive: true, memberships: { where: { companyId: { in: allIds } }, select: { role: { select: { permissions: true } } } } } }) : [],
  ]);
  const wanted = new Set(rows.filter((r) => isAuto(r)).map((r) => r.itemNo!.toLowerCase())), byItem = new Map<string, SpendLine[]>();
  if (wanted.size) for (const l of s.lines) { const k = l.itemNo?.toLowerCase(); if (k && wanted.has(k)) { if (!byItem.has(k)) byItem.set(k, []); byItem.get(k)!.push(l); } }
  const convert = await loadConverter([s.currency, s.ownCurrency, ...rows.map((r) => r.currencyCode), ...targets.map((t) => t.currencyCode), ...[...byItem.values()].flatMap((ls) => ls.map((l) => l.currency))]);
  const savings = rows.map((r) => track(r, byItem.get(r.itemNo?.toLowerCase() ?? "") ?? [], s, convert));
  const target = (userId: string, year: number) => {
    const t = targets.find((x) => x.userId === userId && x.year === year);
    return t ? convert(Number(t.amount), t.currencyCode, s.currency, new Date(Date.UTC(year, 0, 1))) ?? 0 : null;
  };
  // The target as the admin typed it, for the form. It is converted only when the currency of Spend analysis changed since then.
  const stored = (year: number) => new Map(targets.filter((t) => t.year === year).map((t) => [t.userId, t.currencyCode === s.ownCurrency ? Number(t.amount) : Math.round(convert(Number(t.amount), t.currencyCode, s.ownCurrency, new Date(Date.UTC(year, 0, 1))) ?? 0)]));
  // Everybody whose savings this user can choose, also before their first saving: the buyers, and who has a target or savings.
  const people = new Map([
    ...users.filter((u) => canOwnSavings(u) || targets.some((t) => t.userId === u.id)).map((u) => [u.id, u.name] as const),
    ...savings.map((x) => [x.ownerId, x.owner.name] as const),
  ]);
  const targetYears = targets.filter((t) => people.has(t.userId)).map((t) => t.year);
  return { s, savings, target, stored, people, targetYears };
}

function track(r: SavingRow, lines: SpendLine[], s: Spend, convert: Awaited<ReturnType<typeof loadConverter>>): TrackedSaving {
  const day = r.startsOn ?? r.createdAt, auto = isAuto(r), uses: Use[] = [];
  const shown = (v: number, date = day) => convert(v, r.currencyCode, s.currency, date) ?? 0;
  if (auto && r.startsOn && isAgreed(r)) {
    const from = r.startsOn.getTime(), to = addMonths(r.startsOn, 12).getTime(), old = Number(r.oldPrice), agreed = Number(r.newPrice);
    for (const l of lines) {
      const t = l.date.getTime();
      if (t < from || t >= to || l.companyId !== r.companyId || (r.supplierId && l.supplierId !== r.supplierId) || !l.unitPrice || l.unitPrice <= 0 || !l.quantity || l.quantity <= 0) continue;
      const paid = convert(l.unitPrice, l.currency, r.currencyCode, l.date);
      if (paid === null) continue;
      // A purchase in another currency moves a little with the exchange rate, so it gets more room before a warning.
      uses.push({ line: l, paid, saved: shown(Math.max(0, old - paid) * l.quantity, l.date), tooDear: paid > agreed * (l.currency === r.currencyCode ? 1.005 : 1.03) });
    }
    uses.sort((a, b) => b.line.date.getTime() - a.line.date.getTime());
  }
  const achievedShown = !isAgreed(r) ? null : r.achieved !== null ? shown(Number(r.achieved)) : auto ? uses.reduce((x, u) => x + u.saved, 0) : 0;
  return { ...r, year: savingYear(r), auto, expectedShown: shown(Number(r.expected)), achievedShown, uses };
}

export function savingSums(list: TrackedSaving[]) {
  const agreed = list.filter((x) => isAgreed(x) && counts(x)), add = (ls: TrackedSaving[], f: (x: TrackedSaving) => number) => ls.reduce((a, x) => a + f(x), 0);
  const of = (type: SavingType) => add(agreed.filter((x) => x.type === type), (x) => x.expectedShown);
  return { agreed: add(agreed, (x) => x.expectedShown), achieved: add(agreed, (x) => x.achievedShown ?? 0), reduction: of("REDUCTION"), avoidance: of("AVOIDANCE") };
}

// ---- KPIs ----
export type KpiRow = { id: string; name: string; role: string; target: number | null; agreed: number; achieved: number; contract: number | null; spend: number; covered: number; onTime: number | null; delivered: number; score: number | null };

export async function loadKpis(user: CurrentUser, wantedYear?: string, shownIn?: string, now = new Date()) {
  const { s, savings, target, stored } = await loadSavings(user, shownIn), tenantId = user.tenantId, allIds = allSavingsCompanyIds(user), everybody = allIds.length > 0;
  const companyIds = everybody ? allIds : spendCompanyIds(user);
  const targetYears = (await db.savingTarget.findMany({ where: { tenantId, ...(everybody ? {} : { userId: user.id }) }, select: { userId: true, year: true } }));
  const years = [...new Set([now.getUTCFullYear(), now.getUTCFullYear() + 1, ...targetYears.map((t) => t.year), ...savings.map((x) => x.year), ...s.lines.map((l) => l.date.getUTCFullYear())])].sort((a, b) => b - a);
  const year = years.includes(Number(wantedYear)) ? Number(wantedYear) : now.getUTCFullYear();
  const inYear = { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) };
  const lines = s.lines.filter((l) => l.date.getUTCFullYear() === year && companyIds.includes(l.companyId));
  const [users, deliveries, scores] = await Promise.all([
    db.user.findMany({ where: { tenantId, ...(everybody ? {} : { id: user.id }) }, select: { id: true, name: true, isActive: true, memberships: { where: { companyId: { in: companyIds } }, select: { role: { select: { name: true, permissions: true } } } } }, orderBy: { name: "asc" } }),
    moduleOn(user.tenant, "purchase_orders") ? db.purchaseOrderLine.findMany({ where: { deliveredOn: inYear, dueDate: { not: null }, po: { tenantId, companyId: { in: companyIds }, status: { not: "CANCELLED" }, ...(everybody ? {} : { buyerId: user.id }) } }, select: { deliveredOn: true, dueDate: true, po: { select: { buyerId: true } } } }) : [],
    moduleOn(user.tenant, "evaluations") ? db.supplierEvaluation.findMany({ where: { tenantId, status: "SUBMITTED", supplierId: { in: [...new Set(lines.map((l) => l.supplierId))] } }, orderBy: [{ periodTo: "desc" }, { submittedAt: "desc" }], distinct: ["supplierId"], select: { supplierId: true, total: true } }) : [],
  ]);
  const scoreOf = new Map(scores.filter((x) => x.total !== null).map((x) => [x.supplierId, Number(x.total)]));
  const facts = (ls: SpendLine[], ds: typeof deliveries, mine: TrackedSaving[]) => {
    const spend = total(ls), covered = total(ls.filter((l) => l.underContract)), rated = [...new Set(ls.map((l) => l.supplierId))].flatMap((id) => scoreOf.get(id) ?? []);
    const { agreed, achieved } = savingSums(mine);
    return {
      agreed, achieved, spend, covered, contract: s.hasContracts && spend > 0 ? covered / spend : null, delivered: ds.length,
      onTime: ds.length ? ds.filter((d) => d.deliveredOn! <= d.dueDate!).length / ds.length : null, score: rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : null,
    };
  };
  const ofYear = savings.filter((x) => x.year === year && (x.ownerId === user.id || companyIds.includes(x.companyId)));
  const rows: KpiRow[] = users.flatMap((u) => {
    const mine = ofYear.filter((x) => x.ownerId === u.id), goal = target(u.id, year);
    // The people who can own savings, and everybody else who has a target or savings in this year.
    if (!canOwnSavings(u) && goal === null && !mine.length) return [];
    return [{ id: u.id, name: u.name, role: [...new Set(u.memberships.map((m) => m.role.name))].join(", "), target: goal, ...facts(lines.filter((l) => l.buyerId === u.id), deliveries.filter((d) => d.po.buyerId === u.id), mine) }];
  });
  const own = everybody ? lines : lines.filter((l) => l.buyerId === user.id), goals = rows.filter((x) => x.target !== null);
  const team = { target: goals.length ? goals.reduce((a, x) => a + x.target!, 0) : null, ...facts(own, deliveries, ofYear) };
  return { s, year, years, everybody, stored: stored(year), sums: savingSums(ofYear), rows, team, hasPOs: moduleOn(user.tenant, "purchase_orders"), hasScores: moduleOn(user.tenant, "evaluations") };
}
export type Kpis = Awaited<ReturnType<typeof loadKpis>>;
