"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { receiptFile } from "@/lib/receipt-file";
import { emailTicket, type News } from "@/lib/ticket-mail";
import { canWork, deskPeople, findTicket, openDesks, requireTickets, todayAt, type TicketRow } from "@/lib/tickets";

export type State = { error: string } | null;
const MAX_FILES = 5;
const text = (fd: FormData, key: string, max: number) => String(fd.get(key) ?? "").trim().slice(0, max);
const day = (v: string) => { const d = new Date(`${v}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) ? d : null; };

async function files(fd: FormData) {
  const given = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0), out = [];
  if (given.length > MAX_FILES) return { error: `You can add up to ${MAX_FILES} files at once.` };
  for (const f of given) {
    const r = await receiptFile(f);
    if ("error" in r) return { error: r.error! };
    out.push({ fileName: r.fileName, mime: r.mime, size: r.size, data: r.data });
  }
  return { files: out };
}
const log = (user: CurrentUser, t: { id: string; number: string }, action: string, details: Record<string, string> = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `ticket.${action}`, entityType: "Ticket", entityId: t.id, details: { number: t.number, ...details } });
const tell = (id: string, user: CurrentUser, news: Omit<News, "by">) => after(() => emailTicket(id, { ...news, by: { id: user.id, name: user.name } }));
const neededError = (d: Date | null, today: Date) => (!d ? "Choose the day you need it." : d < today ? "The day you need it cannot be in the past." : d.getTime() > today.getTime() + 730 * 86_400_000 ? "The day you need it is too far away." : null);

export async function openTicket(_: State, fd: FormData): Promise<State> {
  const { user, access, settings } = await requireTickets();
  if (!access.create) return { error: "Your role cannot open tickets." };
  const desk = (await openDesks(access.companyId)).find((d) => d.departmentId === text(fd, "departmentId", 40));
  if (!desk) return { error: "Choose the department that can help." };
  const issue = text(fd, "issueId", 40), title = text(fd, "title", 120), description = text(fd, "description", 5000), poNumber = text(fd, "po", 40), neededBy = day(text(fd, "neededBy", 10));
  if (!issue || (issue !== "other" && !desk.issues.some((i) => i.id === issue))) return { error: "Choose what kind of problem it is, or \"Other\"." };
  if (!title) return { error: "Say in a few words what it is about." };
  const wrong = neededError(neededBy, todayAt(settings));
  if (wrong) return { error: wrong };
  const po = poNumber ? await db.purchaseOrder.findFirst({ where: { companyId: access.companyId, number: { equals: poNumber, mode: "insensitive" } }, select: { id: true } }) : null;
  if (poNumber && !po) return { error: `There is no purchase order ${poNumber}. Correct the number or leave it empty.` };
  const added = await files(fd);
  if (added.error) return { error: added.error };
  const t = await db.$transaction(async (tx) => {
    const s = await tx.ticketSettings.update({ where: { companyId: access.companyId }, data: { nextNumber: { increment: 1 } } });
    const made = await tx.ticket.create({ data: {
      tenantId: user.tenantId, companyId: access.companyId, number: `T-${String(s.nextNumber - 1).padStart(6, "0")}`, departmentId: desk.departmentId, issueId: issue === "other" ? null : issue, title, description, neededBy: neededBy!, urgent: fd.get("urgent") === "on",
      isPrivate: desk.isPrivate, poId: po?.id, createdById: user.id, assigneeId: desk.responsible!.id,
    } });
    await tx.ticketEvent.create({ data: { ticketId: made.id, userId: user.id, kind: "opened", createdAt: made.openedAt, files: { create: added.files!.map((f) => ({ ...f, ticketId: made.id })) } } });
    return made;
  }, { timeout: 30_000 });
  await log(user, t, "opened");
  tell(t.id, user, { kind: "opened" });
  redirect(`/tickets/${t.id}?msg=${encodeURIComponent(desk.responsible!.id === user.id ? `${t.number} saved.` : `${t.number} sent. ${desk.responsible!.name} gets an email.`)}`);
}

// Finds the ticket, or goes back to the list when this person may not see it.
async function open(fd: FormData) {
  const { user, access, settings } = await requireTickets(), t = await findTicket(user, text(fd, "id", 40));
  if (!t) redirect("/tickets");
  return { user, access, settings, t, work: canWork(user, t), own: t.createdById === user.id };
}
const go = (t: TicketRow, p: { msg?: string; error?: string }): never => redirect(`/tickets/${t.id}?${new URLSearchParams(p)}`);
const CHANGED = "Somebody changed this ticket at the same moment. Please look at it again.";

export async function writeMessage(_: State, fd: FormData): Promise<State> {
  const { user, t, own } = await open(fd), message = text(fd, "text", 5000), added = await files(fd);
  if (added.error) return { error: added.error };
  if (!message && !added.files!.length) return { error: "Write something or add a file first." };
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "message", text: message || null, files: { create: added.files!.map((f) => ({ ...f, ticketId: t.id })) } } });
  tell(t.id, user, { kind: "message", text: message });
  const to = [...new Map([t.createdBy, t.assignee].filter((p) => p.id !== user.id && p.isActive).map((p) => [p.id, p.name])).values()];
  return go(t, { msg: to.length ? `Sent. ${to.join(" and ")} ${to.length === 1 ? "gets" : "get"} an email.${t.status === "CLOSED" ? own ? " The ticket is still closed. Is the problem still there? Click \"Open again\"." : " The ticket is still closed." : ""}` : "Saved." });
}

export async function startTicket(fd: FormData) {
  const { user, t, work } = await open(fd);
  if (!work) return go(t, { error: "Only the people who work on this ticket can start it." });
  // Whoever starts it, has it.
  const { count } = await db.ticket.updateMany({ where: { id: t.id, status: "OPEN" }, data: { status: "IN_PROGRESS", startedAt: new Date(), assigneeId: user.id } });
  if (!count) return go(t, { error: CHANGED });
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "started" } });
  await log(user, t, "started");
  return go(t, { msg: "Work started. The ticket is now in progress and yours." });
}

export async function giveTicket(fd: FormData) {
  const { user, t, work } = await open(fd), to = (await deskPeople(t)).find((p) => p.id === text(fd, "userId", 40)), note = text(fd, "text", 1000) || null;
  if (!work) return go(t, { error: "Only the people who work on this ticket can give it to somebody else." });
  if (t.status === "CLOSED") return go(t, { error: "This ticket is closed." });
  if (!to || to.id === t.assigneeId) return go(t, { error: "Choose another colleague." });
  const { count } = await db.ticket.updateMany({ where: { id: t.id, assigneeId: t.assigneeId, status: { not: "CLOSED" } }, data: { assigneeId: to.id } });
  if (!count) return go(t, { error: CHANGED });
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "given", text: `to ${to.name}${note ? `: ${note}` : ""}` } });
  await log(user, t, "given");
  tell(t.id, user, { kind: "given", text: note });
  if (!(await findTicket(user, t.id))) redirect(`/tickets?${new URLSearchParams({ msg: `${to.name} has ${t.number} now and gets an email.` })}`);
  return go(t, { msg: to.id === user.id ? "The ticket is now yours." : `${to.name} has the ticket now and gets an email.` });
}

// The wrong department was chosen. It starts there as Open, with the same opening time.
export async function moveTicket(fd: FormData) {
  const { user, access, t, work } = await open(fd), desk = (await openDesks(t.companyId)).find((d) => d.departmentId === text(fd, "departmentId", 40)), note = text(fd, "text", 1000) || null;
  if (!work) return go(t, { error: "Only the people who work on this ticket can move it." });
  if (t.status === "CLOSED") return go(t, { error: "This ticket is closed." });
  if (!desk || desk.departmentId === t.departmentId) return go(t, { error: "Choose another department." });
  const { count } = await db.ticket.updateMany({ where: { id: t.id, departmentId: t.departmentId, status: { not: "CLOSED" } }, data: { departmentId: desk.departmentId, assigneeId: desk.responsible!.id, issueId: null, status: "OPEN", startedAt: null, isPrivate: t.isPrivate || desk.isPrivate } });
  if (!count) return go(t, { error: CHANGED });
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "moved", text: `from ${t.department.name} to ${desk.department.name}, ${desk.responsible!.name}${note ? `: ${note}` : ""}` } });
  await log(user, t, "moved", { to: desk.department.name });
  tell(t.id, user, { kind: "moved", text: note });
  const msg = `${t.number} moved to ${desk.department.name}. ${desk.responsible!.name} has it now.`;
  if (await findTicket(user, t.id)) return go(t, { msg });
  redirect(`/tickets?${new URLSearchParams({ msg, ...(access.team.length ? {} : { tab: "mine" }) })}`);
}

export async function changeNeededBy(fd: FormData) {
  const { user, settings, t, work, own } = await open(fd), to = day(text(fd, "neededBy", 10)), wrong = neededError(to, todayAt(settings));
  if ((!work && !own) || t.status === "CLOSED") return go(t, { error: "You cannot change this day." });
  if (wrong) return go(t, { error: wrong });
  if (to!.getTime() === t.neededBy.getTime()) return go(t, {});
  await db.ticket.update({ where: { id: t.id }, data: { neededBy: to! } });
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "changed", text: `the needed day from ${formatDate(t.neededBy)} to ${formatDate(to!)}` } });
  return go(t, { msg: `Needed by ${formatDate(to!)} now.` });
}

export async function closeTicket(_: State, fd: FormData): Promise<State> {
  const { user, t, work, own } = await open(fd), result = text(fd, "result", 20), solution = text(fd, "solution", 1000);
  const noNeed = result === "not_needed";
  if (noNeed ? !own : !work) return { error: "Only the people who work on this ticket can close it." };
  if (!noNeed && !["solved", "not_solved"].includes(result)) return { error: "Choose \"Solved\" or \"Not solved\"." };
  if (!noNeed && !solution) return { error: result === "solved" ? "Write one line about the solution." : "Write one line why it could not be solved." };
  const now = new Date();
  // Closed without "Start work": then the work began now.
  const { count } = await db.ticket.updateMany({ where: { id: t.id, status: { not: "CLOSED" } }, data: { status: "CLOSED", closedAt: now, closedById: user.id, solved: noNeed ? null : result === "solved", solution: noNeed ? "No longer needed." : solution, ...(t.startedAt || noNeed ? {} : { startedAt: now }) } });
  if (!count) return { error: CHANGED };
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "closed", createdAt: now, text: noNeed ? "No longer needed." : `${result === "solved" ? "Solved" : "Not solved"}: ${solution}` } });
  await log(user, t, "closed");
  tell(t.id, user, { kind: "closed" });
  return go(t, { msg: own ? "The ticket is closed." : `The ticket is closed. ${t.createdBy.name} gets an email.` });
}

export async function reopenTicket(_: State, fd: FormData): Promise<State> {
  const { user, settings, t, work, own } = await open(fd), why = text(fd, "text", 1000);
  if (!own && !work) return { error: "Only the person who asked, or the department, can open it again." };
  if (!why) return { error: "Write in one line what is still wrong." };
  // Did the colleague leave? Then the responsible person of the department gets it.
  const lead = t.department.ticketDesk?.responsible, today = todayAt(settings);
  const { count } = await db.ticket.updateMany({ where: { id: t.id, status: "CLOSED" }, data: { status: "OPEN", startedAt: null, closedAt: null, closedById: null, solved: null, solution: null, ...(t.assignee.isActive || !lead?.isActive ? {} : { assigneeId: lead.id }), ...(t.neededBy < today ? { neededBy: today } : {}) } });
  if (!count) return { error: CHANGED };
  await db.ticketEvent.create({ data: { ticketId: t.id, userId: user.id, kind: "reopened", text: why } });
  await log(user, t, "reopened");
  tell(t.id, user, { kind: "reopened", text: why });
  return go(t, { msg: "The ticket is open again." });
}
