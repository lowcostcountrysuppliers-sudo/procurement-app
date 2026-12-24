import "server-only";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { DEFAULT_DEPARTMENTS } from "@/lib/departments";
import { scoreTone, type Question } from "@/lib/evaluation-shared";
import type { Prisma } from "@/generated/prisma/client";

const on = (u: CurrentUser) => moduleOn(u.tenant, "evaluations");
// Buyers and company admins start evaluations and see all of them.
export const canManageEvaluations = (u: CurrentUser) => on(u) && hasPermission(u, "supplier.manage");

const DEFAULT_CRITERIA = [
  { name: "Quality", weight: 30, departmentName: "Quality", help: "Do the goods or services meet the specification? Count complaints, rejects and returns." },
  { name: "Delivery on time", weight: 30, departmentName: "Purchasing", help: "Were deliveries on the agreed date and complete?" },
  { name: "Price", weight: 15, departmentName: "Purchasing", help: "Are prices competitive and stable?" },
  { name: "Communication", weight: 15, departmentName: "Purchasing", help: "Does the supplier answer quickly and tell us about problems in time?" },
  { name: "Documents and certificates", weight: 10, departmentName: "Quality", help: "Are certificates, test reports and invoices correct and up to date?" },
];

// Every customer starts with the standard criteria; the admin can change them in Settings.
export async function getCriteria(tenantId: string) {
  const find = () => db.evalCriterion.findMany({ where: { tenantId }, orderBy: { sortOrder: "asc" } });
  const list = await find();
  if (list.length) return list;
  await db.evalCriterion.createMany({ data: DEFAULT_CRITERIA.map((c, i) => ({ ...c, tenantId, sortOrder: i })), skipDuplicates: true });
  return find();
}

const Q = (section: string, ...texts: string[]): Question[] => texts.map((t) => (t.startsWith("!") ? { section, text: t.slice(1), good: "no" } : { section, text: t, good: "yes" }));
const DEFAULT_QUESTIONS: Question[] = [
  ...Q("Quality management", "Do you have a certified quality management system, for example ISO 9001?", "Do you inspect finished goods before every shipment?", "Do you record customer complaints and their causes?"),
  ...Q("Health and safety", "Do you have a written health and safety policy?", "Do employees receive safety training at least once a year?", "!Were there any serious work accidents in the last 12 months?"),
  ...Q("Compliance and governance", "Do you have a written code of conduct against bribery and corruption?", "Can employees report misconduct confidentially?"),
  ...Q("Human rights", "Do you check the age of every employee before they start work?", "Are wages and working hours in line with local law?", "Do you ask your own suppliers to respect human rights?"),
  ...Q("Environment", "Do you have an environmental management system, for example ISO 14001?", "Do you measure your energy use or CO2 emissions?"),
  ...Q("Business continuity", "Do you have a plan for keeping up deliveries during a crisis?", "!Does one customer bring in more than half of your sales?"),
  ...Q("Product traceability", "Do you keep records that identify every product or batch you deliver?", "Can you trace raw materials back to the original producer?"),
  ...Q("Information security and privacy", "Do you protect customer data with access rights and backups?", "Do you follow data protection law, for example GDPR or KVKK?"),
];

export async function getQuestionnaires(tenantId: string) {
  const find = () => db.questionnaire.findMany({ where: { tenantId }, orderBy: { name: "asc" } });
  const list = await find();
  if (list.length) return list;
  await db.questionnaire.createMany({ data: [{ tenantId, name: "Supplier self-assessment", intro: "Please answer these questions about your company. It takes about 10 minutes.", questions: DEFAULT_QUESTIONS }], skipDuplicates: true });
  return find();
}

// ---- Who scores ----
export type Scorer = { userId: string | null; departmentName: string | null };
export const myDepartments = async (userId: string) =>
  [...new Set((await db.membership.findMany({ where: { userId, departmentId: { not: null } }, select: { department: { select: { name: true } } } })).map((m) => m.department!.name))];

export const scoreIsMine = (s: Scorer, userId: string, departments: string[]) => s.userId === userId || (!s.userId && !!s.departmentName && departments.includes(s.departmentName));

// The filter for scores this user has to give or gave.
export async function myScoresWhere(u: CurrentUser): Promise<Prisma.EvaluationScoreWhereInput> {
  const departments = await myDepartments(u.id);
  return { OR: [{ userId: u.id }, { userId: null, departmentName: { in: departments } }, { scoredById: u.id }] };
}
export async function myPendingWhere(u: CurrentUser): Promise<Prisma.SupplierEvaluationWhereInput> {
  const departments = await myDepartments(u.id);
  return { tenantId: u.tenantId, status: "PENDING", scores: { some: { submittedAt: null, OR: [{ userId: u.id }, { userId: null, departmentName: { in: departments } }] } } };
}
export const evaluationWhere = async (u: CurrentUser): Promise<Prisma.SupplierEvaluationWhereInput> =>
  ({ tenantId: u.tenantId, ...(canManageEvaluations(u) ? {} : { scores: { some: await myScoresWhere(u) } }) });

// The menu item: buyers and admins always, others only when they have something to score or follow up.
export async function canViewEvaluations(u: CurrentUser) {
  if (!on(u)) return false;
  if (canManageEvaluations(u)) return true;
  if (await db.improvementAction.count({ where: { tenantId: u.tenantId, ownerId: u.id } })) return true;
  return (await db.supplierEvaluation.count({ where: await evaluationWhere(u) })) > 0;
}

// Active people of a customer with their departments, for "scored by" lists.
export async function scorerOptions(tenantId: string) {
  const [users, departments] = await Promise.all([
    db.user.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, memberships: { select: { department: { select: { name: true } } } } } }),
    db.department.findMany({ where: { tenantId }, select: { name: true }, distinct: ["name"] }),
  ]);
  const people = users.map((u) => ({ id: u.id, name: u.name, email: u.email, departments: [...new Set(u.memberships.flatMap((m) => (m.department ? [m.department.name] : [])))] }));
  const names = [...new Set([...DEFAULT_DEPARTMENTS, ...departments.map((d) => d.name)])].sort((a, b) => a.localeCompare(b));
  return { people, departments: names.map((name) => ({ name, members: people.filter((p) => p.departments.includes(name)).length })) };
}
export type ScorerOptions = Awaited<ReturnType<typeof scorerOptions>>;

export const encodeScorer = (s: Scorer) => (s.userId ? `u:${s.userId}` : s.departmentName ? `d:${s.departmentName}` : "");
// Reads a "scored by" choice; null when the person or department is not in this customer's lists.
export function decodeScorer(v: string, o: ScorerOptions): Scorer | null {
  if (!v) return { userId: null, departmentName: null };
  const rest = v.slice(2);
  if (v.startsWith("u:") && o.people.some((p) => p.id === rest)) return { userId: rest, departmentName: null };
  if (v.startsWith("d:") && o.departments.some((d) => d.name === rest)) return { userId: null, departmentName: rest };
  return null;
}
// Nobody chosen, a person who left, or a department without people: the person who starts the evaluation scores it.
export function resolveScorer(s: Scorer, o: ScorerOptions, starterId: string): Scorer {
  if (s.userId) return o.people.some((p) => p.id === s.userId) ? { userId: s.userId, departmentName: null } : { userId: starterId, departmentName: null };
  if (s.departmentName && o.departments.some((d) => d.name === s.departmentName && d.members)) return { userId: null, departmentName: s.departmentName };
  return { userId: starterId, departmentName: null };
}
export const scorersOf = (s: Scorer, o: ScorerOptions) => (s.userId ? o.people.filter((p) => p.id === s.userId) : o.people.filter((p) => s.departmentName && p.departments.includes(s.departmentName)));
export const scorerName = (s: Scorer, o: ScorerOptions) => (s.userId ? (o.people.find((p) => p.id === s.userId)?.name ?? "A former user") : (s.departmentName ?? ""));

// ---- Facts that help the evaluators ----
type PoFacts = { count: number; totals: Map<string, number>; confirmDays: number[] };
export async function poFacts(u: CurrentUser, supplierIds: string[], from: Date, to: Date) {
  const facts = new Map<string, PoFacts>();
  if (!moduleOn(u.tenant, "purchase_orders")) return facts;
  const pos = await db.purchaseOrder.findMany({
    where: { tenantId: u.tenantId, ...(supplierIds.length ? { supplierId: { in: supplierIds } } : {}), status: { in: ["SENT", "ACKNOWLEDGED", "CLOSED"] }, orderDate: { gte: from, lte: to } },
    select: { supplierId: true, currencyCode: true, netTotal: true, sentAt: true, ackAt: true },
  });
  for (const p of pos) {
    const f: PoFacts = facts.get(p.supplierId) ?? { count: 0, totals: new Map(), confirmDays: [] };
    f.count++;
    f.totals.set(p.currencyCode, (f.totals.get(p.currencyCode) ?? 0) + Number(p.netTotal));
    if (p.sentAt && p.ackAt && p.ackAt >= p.sentAt) f.confirmDays.push((p.ackAt.getTime() - p.sentAt.getTime()) / 86_400_000);
    facts.set(p.supplierId, f);
  }
  return facts;
}

// Suppliers whose latest finished evaluation is red, with the text of the warning on new POs.
export async function redSupplierWarnings(u: CurrentUser) {
  const out = new Map<string, string>();
  if (!on(u)) return out;
  const latest = await db.supplierEvaluation.findMany({
    where: { tenantId: u.tenantId, status: "SUBMITTED" }, orderBy: [{ periodTo: "desc" }, { submittedAt: "desc" }], distinct: ["supplierId"],
    select: { supplierId: true, period: true, total: true, greenFrom: true, amberFrom: true },
  });
  for (const e of latest) {
    if (scoreTone(Number(e.total), Number(e.greenFrom), Number(e.amberFrom)) === "red") out.set(e.supplierId, `This supplier scored only ${Number(e.total)} out of 10 in the ${e.period} evaluation. You can still order from them.`);
  }
  return out;
}

export const supplierRecipient = (s: { email: string | null; contacts: { name: string; email: string | null; isPrimary: boolean }[] }) => {
  const contact = s.contacts.find((c) => c.isPrimary && c.email) ?? s.contacts.find((c) => c.email);
  return { email: contact?.email ?? s.email ?? "", name: contact?.name ?? "" };
};
