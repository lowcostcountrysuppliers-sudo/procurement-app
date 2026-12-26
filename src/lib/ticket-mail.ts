import "server-only";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { APP_URL, emailEnabled, nameCase, sendMail } from "@/lib/email";
import { moduleOn } from "@/lib/modules";
import { blockedTenantIds } from "@/lib/subscription";
import { addDays, daysBetween, daysText, duration, isWeekend, local, mayStart, monthName, periodAt, periodName, shortDay, TICKET_STATUS, tickets, tookMs } from "@/lib/ticket-rules";
import { TICKET_INCLUDE, ticketReport, type TicketRow } from "@/lib/tickets";
import { tellTeams } from "@/lib/teams";
import type { TicketSettings } from "@/generated/prisma/client";

const load = (id: string) => db.ticket.findUnique({ where: { id }, include: { ...TICKET_INCLUDE, company: { select: { name: true } } } });
const link = (id: string) => `${APP_URL}/tickets/${id}`;
// The text of a private ticket never goes into an email.
const name = (t: TicketRow) => (t.isPrivate ? `private ticket ${t.number}` : `ticket ${t.number} "${t.title}"`);
const head = (t: TicketRow) => (t.isPrivate ? `${t.number}, private` : `${t.number} ${t.title}`);
const words = (t: TicketRow, text: string | null | undefined) => (text ? [t.isPrivate ? "The ticket is private, so please read the text in the app." : `"${text}"`] : []);

export type News = { kind: "opened" | "given" | "moved" | "message" | "closed" | "reopened"; by: { id: string; name: string }; text?: string | null };
// Tells the other side, never the person who did it.
export async function emailTicket(id: string, news: News) {
  const t = await load(id);
  if (!t) return;
  const by = nameCase(news.by.name), needed = `Needed by ${formatDate(t.neededBy)}.${t.urgent ? " It is urgent: work has stopped." : ""}`;
  const send = (to: TicketRow["createdBy"] | TicketRow["assignee"], subject: string, lines: string[], button = "Open the ticket") =>
    to.isActive && to.id !== news.by.id ? sendMail({ to: to.email, subject, lines: [`Hello ${nameCase(to.name)},`, ...lines], button: { label: button, url: link(id) }, closing: t.company.name }) : null;
  if (news.kind === "opened") await send(t.assignee, `${t.urgent ? "Urgent: " : ""}New ticket ${head(t)}`, [`${by} needs help from ${t.department.name}: ${name(t)}.`, ...words(t, t.description), needed]);
  if (news.kind === "given" || news.kind === "moved") await send(t.assignee, `${t.urgent ? "Urgent: " : ""}Ticket for you: ${head(t)}`, [`${by} gave you ${name(t)}. It was opened by ${nameCase(t.createdBy.name)}.`, ...words(t, news.text), needed]);
  if (news.kind === "message") await Promise.all([t.createdBy, ...(t.assignee.id === t.createdBy.id ? [] : [t.assignee])].map((p) => send(p, `New message: ${head(t)}`, [`${by} wrote in ${name(t)}:`, ...words(t, news.text), ...(news.text ? [] : ["A file was added."])])));
  if (news.kind === "closed") {
    await send(t.createdBy, `${t.solved === false ? "Closed, not solved" : "Solved"}: ${head(t)}`, [`${by} closed your ${name(t)}${t.solved === false ? " as not solved" : ""}.`, ...words(t, t.solution), "Is the problem still there? Open the ticket and click \"Open again\"."]);
    if (t.assignee.id !== t.createdBy.id) await send(t.assignee, `Closed: ${head(t)}`, [`${by} closed ${name(t)}. You do not have to do anything more.`, ...words(t, t.solution)]);
  }
  if (news.kind === "reopened") await send(t.assignee, `Opened again: ${head(t)}`, [`${by} opened ${name(t)} again.`, ...words(t, news.text), needed]);
}

// ---------- Every morning, and every Monday ----------

// The day is recorded before the email goes out, so nobody gets it twice.
async function first(kind: string, refId: string, sentOn: Date) {
  try { await db.ticketReminder.create({ data: { kind, refId, sentOn } }); return true; } catch { return false; }
}

// Runs every few minutes. Each company has its own time zone and time of day.
export async function runTicketEmails(now = new Date()) {
  if (!emailEnabled()) return { sent: 0 };
  const all = await db.ticketSettings.findMany({ where: { company: { tenantId: { notIn: await blockedTenantIds() } } }, include: { company: { include: { tenant: { select: { modulesOff: true } } } } } });
  let sent = 0;
  for (const s of all) {
    if (!moduleOn(s.company.tenant, "tickets")) continue;
    const { day, minutes } = local(now, s.timeZone);
    if (!mayStart(minutes, s.morningAt)) continue;
    if (s.mondayReport && day.getUTCDay() === 1) sent += await mondayReport(s, s.company.name, day);
    if (isWeekend(day) && !s.weekends) continue;
    const open = await db.ticket.findMany({ where: { companyId: s.companyId, status: { not: "CLOSED" } }, include: TICKET_INCLUDE, orderBy: [{ neededBy: "asc" }, { openedAt: "asc" }] });
    if (s.morningOn) sent += await morning(s, s.company.name, day, now, open);
    if (s.lateNoticeDays) sent += await lateNotices(s, s.company.name, day, open);
  }
  return { sent };
}

// A ticket of somebody who left goes to the responsible person of the department.
const holder = (t: TicketRow) => (t.assignee.isActive ? t.assignee : t.department.ticketDesk?.responsible?.isActive ? t.department.ticketDesk.responsible : null);

async function morning(s: TicketSettings, company: string, day: Date, now: Date, open: TicketRow[]) {
  let sent = 0;
  for (const [userId, list] of Map.groupBy(open.filter(holder), (t) => holder(t)!.id)) {
    if (!(await first("morning", `${s.companyId}:${userId}`, day))) continue;
    const who = holder(list[0])!, late = list.filter((t) => t.neededBy < day), today = list.filter((t) => t.neededBy.getTime() === day.getTime()), later = list.filter((t) => t.neededBy > day);
    const row = (t: TicketRow, note: string) => `• ${t.urgent ? "URGENT: " : ""}${head(t)}\n   ${[note, `from ${nameCase(t.createdBy.name)}`, t.status === "OPEN" ? "not started yet" : "in progress", `opened ${duration(now.getTime() - t.openedAt.getTime())} ago`].filter(Boolean).join(", ")}`;
    const team = open.filter((t) => t.department.ticketDesk?.responsibleId === userId && !list.includes(t)), teamLate = team.filter((t) => t.neededBy < day).length;
    const count = [late.length && `${late.length} late`, today.length && `${today.length} for today`, later.length && `${later.length} for later`].filter(Boolean).join(", ");
    if (await sendMail({
      to: who.email, subject: `Your tickets today: ${count}`,
      lines: [
        `Hello ${nameCase(who.name)},`, `${tickets(list.length)} ${list.length === 1 ? "is" : "are"} waiting for you.`,
        ...(late.length ? [`LATE\n${late.map((t) => row(t, `${daysText(daysBetween(t.neededBy, day))} late`)).join("\n")}`] : []), ...(today.length ? [`FOR TODAY\n${today.map((t) => row(t, "")).join("\n")}`] : []), ...(later.length ? [`LATER\n${later.map((t) => row(t, `needed by ${shortDay(t.neededBy)}`)).join("\n")}`] : []),
        ...(team.length ? [`Your team has ${team.length} more ticket${team.length === 1 ? "" : "s"}, ${teamLate ? `${teamLate} late` : "none late"}.`] : []),
      ],
      button: { label: "Open my tickets", url: `${APP_URL}/tickets` }, closing: company,
    })) sent++;
  }
  return sent;
}

// Once per ticket and date: the responsible person of the department hears that a colleague's ticket is late.
async function lateNotices(s: TicketSettings, company: string, day: Date, open: TicketRow[]) {
  let sent = 0;
  for (const t of open) {
    const lead = t.department.ticketDesk?.responsible, late = daysBetween(t.neededBy, day);
    // Teams hears about every late ticket once, also when the responsible person has it. Never about private ones.
    if (late >= s.lateNoticeDays && !t.isPrivate && (await first("late-teams", t.id, t.neededBy))) await tellTeams(s.companyId, "ticket_late", {
      title: "A ticket is late", path: `/tickets/${t.id}`,
      facts: [["Ticket", `${t.number} ${t.title}`], ["Department", t.department.name], ["Who has it", nameCase(t.assignee.name)], ["Needed by", `${formatDate(t.neededBy)}, ${daysText(late)} late`]],
    });
    if (late < s.lateNoticeDays || !lead?.isActive || holder(t)?.id === lead.id || !(await first("late", t.id, t.neededBy))) continue;
    if (await sendMail({ to: lead.email, subject: `${daysText(late)} late: ${head(t)}`, lines: [`Hello ${nameCase(lead.name)},`, `${nameCase(t.assignee.name)} has ${name(t)} from ${nameCase(t.createdBy.name)}. It was needed by ${formatDate(t.neededBy)} and is ${TICKET_STATUS[t.status].toLowerCase()}.`, "Please ask if help is needed, or give the ticket to a colleague."], button: { label: "Open the ticket", url: link(t.id) }, closing: company })) sent++;
  }
  return sent;
}

// Company admins get all departments, responsible persons their own.
async function mondayReport(s: TicketSettings, company: string, day: Date) {
  const members = await db.membership.findMany({ where: { companyId: s.companyId, user: { isActive: true } }, include: { user: { select: { id: true, name: true, email: true, ticketDesks: { where: { department: { companyId: s.companyId } }, select: { departmentId: true, department: { select: { name: true } } } } } }, role: { select: { permissions: true } } } });
  const week = periodAt("week", addDays(day, -7));
  let sent = 0;
  for (const mine of Map.groupBy(members, (m) => m.userId).values()) {
    const user = mine[0].user, admin = mine.some((m) => m.role.permissions.includes("admin.settings"));
    if ((!admin && !user.ticketDesks.length) || (await db.ticketReminder.count({ where: { kind: "report", refId: `${s.companyId}:${user.id}`, sentOn: day } }))) continue;
    const r = await ticketReport(s.companyId, admin ? null : user.ticketDesks.map((d) => d.departmentId), "week", week.from, s.timeZone), n = r.now;
    if (!n.opened.length && !n.closed.length && !n.waiting.length) continue;
    if (!(await first("report", `${s.companyId}:${user.id}`, day))) continue;
    const slowest = n.closed.toSorted((a, b) => tookMs(b) - tookMs(a))[0], thisMonth = r.months[0], avg = (ms: number | null) => (ms === null ? "nothing closed" : duration(ms));
    if (await sendMail({
      to: user.email, subject: `Tickets last week: ${n.opened.length} opened, ${n.closed.length} closed, ${n.open + n.inProgress} waiting`,
      lines: [
        `Hello ${nameCase(user.name)},`, `This is the ticket report for ${periodName("week", week)}${admin ? "" : `, ${user.ticketDesks.map((d) => d.department.name).join(", ")}`}.`,
        [`Opened last week: ${n.opened.length} (${r.before.opened.length} the week before)`, `Closed last week: ${n.closed.length} (${r.before.closed.length} the week before)`, `Closed in ${monthName(thisMonth.from)}: ${thisMonth.closed.length}`].join("\n"),
        [`Open, not started: ${n.open}`, `In progress: ${n.inProgress}`, `Late: ${n.late}`].join("\n"),
        [`Average time to close: ${avg(n.average)} (${avg(r.before.average)} the week before)`, ...(slowest ? [`Slowest: ${slowest.number}, ${duration(tookMs(slowest))}`] : [])].join("\n"),
        ...(r.byDepartment.length > 1 ? [r.byDepartment.map((d) => `${d.name}: ${d.opened.length} opened, ${d.closed.length} closed, ${d.open + d.inProgress} waiting${d.late ? `, ${d.late} late` : ""}`).join("\n")] : []),
      ],
      button: { label: "Open the report", url: `${APP_URL}/tickets/report?by=week&p=${week.key}` }, closing: company,
    })) sent++;
  }
  return sent;
}
