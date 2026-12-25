import { getCurrentUser } from "@/lib/auth";
import { fileResponse } from "@/lib/files";
import { clock, DAY, dayOf, daysBetween, local, onTime, OTHER, startOf, TICKET_STATUS, tookMs } from "@/lib/ticket-rules";
import { canUseTickets, mayRead, reportChoice, ticketAccess, ticketReport, ticketSettings, todayAt } from "@/lib/tickets";
import { toXlsx, XLSX_MIME, type Cell } from "@/lib/xlsx-write";

// Excel with the choices of the report page: every ticket that was opened, closed or still waiting in the period.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !(await canUseTickets(user))) return new Response("Not allowed", { status: 403 });
  const access = await ticketAccess(user), settings = await ticketSettings(access.companyId), zone = settings.timeZone;
  const choice = await reportChoice(access, settings, Object.fromEntries(new URL(req.url).searchParams));
  if (!choice) return new Response("Not allowed", { status: 403 });
  const r = await ticketReport(access.companyId, choice.departments, choice.by, choice.at, zone), start = startOf(r.period.from, zone), stop = startOf(r.period.to, zone), today = todayAt(settings);
  const rows = [...new Map([...r.now.opened, ...r.now.closed, ...r.now.waiting].map((t) => [t.id, t])).values()].sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
  const inside = (d: Date | null) => (d && d >= start && d < stop ? "Yes" : "No"), time = (d: Date) => clock(local(d, zone).minutes);
  const sheet: Cell[][] = [["Ticket", "Department", "Problem", "Title", "From", "Responsible", "Status today", "Urgent", "Needed by", "Days late today", "Opened on", "Opened at", "Started on", "Closed on", "Closed at", "Days to close", "Closed on time", "Result", "Solution", "Opened in this period", "Closed in this period"],
    ...rows.map((t): Cell[] => {
      const read = mayRead(user.id, t), late = t.status === "CLOSED" ? 0 : daysBetween(t.neededBy, today);
      return [t.number, t.department.name, t.isPrivate ? "Private" : t.issue?.name ?? OTHER, read ? t.title : "Private ticket", read ? t.createdBy.name : "Private", t.assignee.name, TICKET_STATUS[t.status], t.urgent ? "Yes" : "No", t.neededBy, late > 0 ? late : null, dayOf(t.openedAt, zone), time(t.openedAt), t.startedAt && dayOf(t.startedAt, zone), t.closedAt && dayOf(t.closedAt, zone), t.closedAt && time(t.closedAt),
        t.closedAt ? Math.round((tookMs(t) / DAY) * 100) / 100 : null, t.closedAt ? (onTime(t, zone) ? "Yes" : "No") : null, t.status === "CLOSED" ? (t.solved === null ? "No longer needed" : t.solved ? "Solved" : "Not solved") : null, read ? t.solution : null, inside(t.openedAt), inside(t.closedAt)];
    })];
  const name = ["tickets", choice.by, r.period.key, choice.department?.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")].filter(Boolean).join("-");
  return fileResponse({ data: await toXlsx("Tickets", sheet, sheet[0].map((h) => (["Title", "Solution"].includes(String(h)) ? 40 : 18))), mime: XLSX_MIME, fileName: `${name}.xlsx` });
}
