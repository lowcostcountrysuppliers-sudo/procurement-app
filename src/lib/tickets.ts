import "server-only";
import { redirect } from "next/navigation";
import { hasPermission, requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { moduleOn } from "@/lib/modules";
import { dayOf, figures, periodAt, zoneFor, type Period } from "@/lib/ticket-rules";
import type { Prisma, TicketSettings } from "@/generated/prisma/client";

// ---------- Who may see and do what ----------

const mine = (u: CurrentUser) => ({ OR: [{ responsibleId: u.id }, { helpers: { some: { userId: u.id } } }] }) satisfies Prisma.TicketDeskWhereInput;
export const ticketsOn = (u: CurrentUser) => moduleOn(u.tenant, "tickets") && u.memberships.length > 0;
export const isAdmin = (u: CurrentUser, companyId: string) => hasPermission(u, "admin.settings", companyId);

// desks: departments whose tickets this person works on. leads: those where new tickets go to this person.
export async function ticketAccess(u: CurrentUser) {
  const home = u.memberships.find((m) => m.role.permissions.includes("admin.settings")) ?? u.memberships[0], companyId = home?.companyId ?? "";
  const desks = await db.ticketDesk.findMany({ where: { department: { companyId }, ...mine(u) }, select: { departmentId: true, responsibleId: true } });
  const team = desks.map((d) => d.departmentId), own = home?.departmentId ? [home.departmentId] : [];
  return { companyId, company: home?.company, admin: !!companyId && isAdmin(u, companyId), create: hasPermission(u, "ticket.create", companyId), team, leads: desks.filter((d) => d.responsibleId === u.id).map((d) => d.departmentId), departments: [...new Set([...team, ...own])] };
}
export type TicketAccess = Awaited<ReturnType<typeof ticketAccess>>;

// The menu: everybody who may open tickets, and everybody who works on them.
export const canUseTickets = async (u: CurrentUser) => ticketsOn(u) && (hasPermission(u, "ticket.create") || (await ticketAccess(u)).team.length > 0);
export async function requireTickets() {
  const user = await requireUser();
  if (!(await canUseTickets(user))) redirect("/dashboard");
  const access = await ticketAccess(user);
  return { user, access, settings: await ticketSettings(access.companyId) };
}

// Everybody sees the tickets they opened or work on. Colleagues of the department and the company admin see the others too, except private ones.
export function ticketWhere(u: CurrentUser): Prisma.TicketWhereInput {
  const admins = u.memberships.filter((m) => isAdmin(u, m.companyId)).map((m) => m.companyId), own = u.memberships.flatMap((m) => (m.departmentId ? [m.departmentId] : []));
  return {
    tenantId: u.tenantId, companyId: { in: u.memberships.map((m) => m.companyId) },
    OR: [{ createdById: u.id }, { assigneeId: u.id }, { department: { ticketDesk: { is: mine(u) } } }, { isPrivate: false, OR: [{ companyId: { in: admins } }, { departmentId: { in: own } }] }],
  };
}
export const TICKET_INCLUDE = {
  createdBy: { select: { id: true, name: true, email: true, isActive: true, memberships: { select: { companyId: true, department: { select: { name: true } } } } } },
  assignee: { select: { id: true, name: true, email: true, isActive: true } }, issue: { select: { name: true } }, po: { select: { id: true, number: true } },
  department: { select: { id: true, name: true, ticketDesk: { include: { responsible: { select: { id: true, name: true, email: true, isActive: true } }, helpers: { select: { user: { select: { id: true, name: true, isActive: true } } } } } } } },
} satisfies Prisma.TicketInclude;
export type TicketRow = Prisma.TicketGetPayload<{ include: typeof TICKET_INCLUDE }>;
export const departmentOf = (t: TicketRow) => t.createdBy.memberships.find((m) => m.companyId === t.companyId)?.department?.name ?? null;

export const findTicket = (u: CurrentUser, id: string) => (ticketsOn(u) ? db.ticket.findFirst({ where: { AND: [{ id }, ticketWhere(u)] }, include: TICKET_INCLUDE }) : Promise.resolve(null));
// Starting, giving away and closing: the person who has it, the people of the department named in Settings, and the company admin.
export function canWork(u: CurrentUser, t: TicketRow) {
  const desk = t.department.ticketDesk;
  return t.assigneeId === u.id || desk?.responsibleId === u.id || !!desk?.helpers.some((h) => h.user.id === u.id) || (!t.isPrivate && isAdmin(u, t.companyId));
}

// ---------- Settings ----------

export async function ticketSettings(companyId: string): Promise<TicketSettings> {
  const found = await db.ticketSettings.findUnique({ where: { companyId } });
  if (found) return found;
  const { countryCode } = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { countryCode: true } });
  await db.ticketSettings.createMany({ data: [{ companyId, timeZone: zoneFor(countryCode) }], skipDuplicates: true });
  return db.ticketSettings.findUniqueOrThrow({ where: { companyId } });
}
export const todayAt = (s: Pick<TicketSettings, "timeZone">) => dayOf(new Date(), s.timeZone);

// Departments that can be chosen: they have an active responsible person.
export const openDesks = (companyId: string) => db.ticketDesk.findMany({
  where: { department: { companyId }, responsible: { is: { isActive: true } } }, orderBy: { department: { name: "asc" } },
  include: { department: { select: { name: true } }, responsible: { select: { id: true, name: true } }, issues: { where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } } },
});
// Who a ticket can be given to: the people named in Settings and, unless it is private, everybody of the department.
export async function deskPeople(t: TicketRow) {
  const desk = t.department.ticketDesk;
  const named = [desk?.responsible, ...(desk?.helpers.map((h) => h.user) ?? [])].filter((x) => !!x);
  const others = t.isPrivate ? [] : await db.user.findMany({ where: { memberships: { some: { departmentId: t.departmentId } } }, select: { id: true, name: true, isActive: true } });
  return [...new Map([...named, ...others].filter((p) => p.isActive).map((p) => [p.id, { id: p.id, name: p.name }])).values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- The report ----------

export const REPORT_PERIODS = 8;
// departments: null = the whole company.
export async function ticketReport(companyId: string, departments: string[] | null, by: "week" | "month", day: Date, zone: string) {
  const period = periodAt(by, day), before = periodAt(by, day, -1), periods = Array.from({ length: REPORT_PERIODS }, (_, i) => periodAt(by, day, i - REPORT_PERIODS + 1)), months = [0, -1, -2, -3, -4, -5].map((n) => periodAt("month", day, n));
  const first = new Date(Math.min(periods[0].from.getTime(), months[5].from.getTime()) - 2 * 86_400_000); // a little earlier, because days begin at another moment elsewhere
  const all = await db.ticket.findMany({
    where: { companyId, ...(departments ? { departmentId: { in: departments } } : {}), OR: [{ closedAt: null }, { closedAt: { gte: first } }] },
    select: { id: true, number: true, title: true, isPrivate: true, status: true, openedAt: true, startedAt: true, closedAt: true, neededBy: true, urgent: true, solved: true, solution: true, createdById: true, assigneeId: true, departmentId: true, department: { select: { name: true, ticketDesk: { select: { responsibleId: true, helpers: { select: { userId: true } } } } } }, issue: { select: { name: true } }, assignee: { select: { name: true } }, createdBy: { select: { name: true } } },
    orderBy: { openedAt: "asc" },
  });
  const of = (p: Period) => ({ ...p, ...figures(all, p, zone) }), now = of(period);
  const names = new Map(all.map((t) => [t.departmentId, t.department.name]));
  const byDepartment = [...names].map(([id, name]) => ({ id, name, ...figures(all.filter((t) => t.departmentId === id), period, zone) })).filter((d) => d.opened.length + d.closed.length + d.waiting.length).sort((a, b) => a.name.localeCompare(b.name));
  // The problems people had in this period. Private tickets are only counted together.
  const issues = [...Map.groupBy(now.opened, (t) => (t.isPrivate ? `${t.department.name}|Private` : `${t.department.name}|${t.issue?.name ?? "Other"}`))].map(([key, list]) => ({ department: key.split("|")[0], name: key.split("|")[1], n: list.length })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return { period, now, before: of(before), periods: periods.map(of), months: months.map(of), byDepartment, issues };
}
export type TicketReport = Awaited<ReturnType<typeof ticketReport>>;
export type ReportTicket = TicketReport["now"]["closed"][number];
// The title of a private ticket is shown only to the people who may read it.
export const mayRead = (userId: string, t: ReportTicket) => !t.isPrivate || t.createdById === userId || t.assigneeId === userId || t.department.ticketDesk?.responsibleId === userId || !!t.department.ticketDesk?.helpers.some((h) => h.userId === userId);

// Reads the choices of the report page and its Excel file. Null: this person has no report.
export async function reportChoice(access: TicketAccess, settings: TicketSettings, sp: Record<string, string | undefined>) {
  if (!access.admin && !access.leads.length) return null;
  const allowed = await db.department.findMany({ where: { companyId: access.companyId, ticketDesk: { isNot: null }, ...(access.admin ? {} : { id: { in: access.leads } }) }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const by = sp.by === "month" ? "month" as const : "week" as const, day = todayAt(settings), asked = /^\d{4}-\d{2}-\d{2}$/.test(sp.p ?? "") ? new Date(`${sp.p}T00:00:00Z`) : day;
  const at = Number.isNaN(asked.getTime()) || asked > day || asked.getUTCFullYear() < 2000 ? day : asked, department = allowed.find((d) => d.id === sp.dep);
  return { by, at, allowed, department, departments: department ? [department.id] : access.admin ? null : access.leads };
}
