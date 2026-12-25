"use server";

import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { START_ISSUES, TIME_ZONES } from "@/lib/ticket-rules";
import { ticketAccess, ticketSettings, ticketsOn } from "@/lib/tickets";

const PATH = "/settings/tickets";
const back = (p: Record<string, string>): never => redirect(`${PATH}?${new URLSearchParams(p)}`);
async function requireAdmin() {
  const user = await requireUser(), access = ticketsOn(user) ? await ticketAccess(user) : null;
  if (!access?.admin) redirect("/dashboard");
  return { user, access };
}
const whole = (v: FormDataEntryValue | null, max: number) => { const n = Number(String(v ?? "").trim() || "x"); return Number.isInteger(n) && n >= 0 && n <= max ? n : null; };

// Who takes the tickets of one department, its problems, the usual time and if they are private.
export async function saveDesk(fd: FormData) {
  const { user, access } = await requireAdmin(), id = String(fd.get("departmentId") ?? "");
  const department = await db.department.findFirst({ where: { id, companyId: access.companyId }, include: { ticketDesk: { include: { issues: { include: { _count: { select: { tickets: true } } } } } } } });
  if (!department) return back({ error: "Department not found." });
  const again = (error: string) => back({ edit: id, error });
  const people = new Set((await db.user.findMany({ where: { isActive: true, memberships: { some: { companyId: access.companyId } } }, select: { id: true } })).map((u) => u.id));
  const responsibleId = String(fd.get("responsibleId") ?? "") || null, helpers = [...new Set(fd.getAll("helpers").map(String))].filter((h) => people.has(h) && h !== responsibleId), days = whole(fd.get("days"), 60), isPrivate = fd.get("isPrivate") === "on";
  if (responsibleId && !people.has(responsibleId)) return again("Choose an active colleague.");
  if (days === null) return again("The usual time must be a whole number of days, from 0 to 60.");
  const old = department.ticketDesk;
  if (!responsibleId && !old) return again("Choose the responsible person.");
  // The first time the usual problems are filled in, so that nobody starts with an empty list.
  const typed = fd.has("issues") ? String(fd.get("issues")).split(/\r?\n/) : START_ISSUES[department.name] ?? [];
  const names = [...new Map(typed.map((n) => n.trim().replace(/\s+/g, " ").slice(0, 60)).filter((n) => n && n.toLowerCase() !== "other").map((n) => [n.toLowerCase(), n])).values()];
  if (names.length > 40) return again("Please use up to 40 problems. A short list is easier to choose from.");
  await db.$transaction(async (tx) => {
    await tx.ticketDesk.upsert({ where: { departmentId: id }, create: { departmentId: id, responsibleId, days, isPrivate }, update: { responsibleId, days, isPrivate } });
    await tx.ticketHelper.deleteMany({ where: { deskId: id } });
    await tx.ticketHelper.createMany({ data: helpers.map((userId) => ({ deskId: id, userId })) });
    const known = new Map((old?.issues ?? []).map((i) => [i.name.toLowerCase(), i]));
    for (const [sortOrder, name] of names.entries()) {
      const i = known.get(name.toLowerCase());
      if (i) await tx.ticketIssue.update({ where: { id: i.id }, data: { name, sortOrder, active: true } }); else await tx.ticketIssue.create({ data: { deskId: id, name, sortOrder } });
    }
    // Taken off the list: deleted when no ticket uses it, otherwise only hidden, because the report still needs the name.
    for (const i of old?.issues ?? []) if (!names.some((n) => n.toLowerCase() === i.name.toLowerCase())) { if (i._count.tickets) await tx.ticketIssue.update({ where: { id: i.id }, data: { active: false } }); else await tx.ticketIssue.delete({ where: { id: i.id } }); }
  });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "ticket.settings_changed", entityType: "Department", entityId: id, details: { department: department.name, responsibleId, helpers, days, isPrivate } });
  back({ saved: department.name });
}

export async function saveFollowUp(fd: FormData) {
  const { user, access } = await requireAdmin(), timeZone = String(fd.get("timeZone") ?? ""), morningAt = whole(fd.get("morningAt"), 1439), lateNoticeDays = whole(fd.get("lateNoticeDays"), 60);
  const now = await ticketSettings(access.companyId);
  if (!TIME_ZONES.includes(timeZone) && timeZone !== now.timeZone) return back({ error: "Choose a time zone from the list." });
  if (morningAt === null) return back({ error: "Choose a time." });
  if (lateNoticeDays === null) return back({ error: "The days must be a whole number from 0 to 60. 0 means no email." });
  const data = { timeZone, morningAt, lateNoticeDays, morningOn: fd.get("morningOn") === "on", weekends: fd.get("weekends") === "yes", mondayReport: fd.get("mondayReport") === "on" };
  await db.ticketSettings.update({ where: { companyId: access.companyId }, data });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "ticket.settings_changed", details: data });
  back({ saved: "Daily follow-up and report" });
}
