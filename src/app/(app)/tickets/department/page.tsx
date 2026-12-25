import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { addDays, dayOf, daysBetween, duration, shortDay, startOf, tookMs } from "@/lib/ticket-rules";
import { requireTickets, TICKET_INCLUDE, ticketWhere, todayAt, type TicketRow } from "@/lib/tickets";
import { Chip, Needed, Notice, primary, Private, TicketHeader, Urgent } from "../ui";

// Everything the department has to do, in three columns, for the daily check.
export default async function DepartmentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { user, access, settings } = await requireTickets(), sp = await searchParams, today = todayAt(settings), zone = settings.timeZone;
  if (!access.team.length) redirect("/tickets");
  const departments = await db.department.findMany({ where: { id: { in: access.team } }, orderBy: { name: "asc" }, select: { id: true, name: true } }), dep = departments.find((d) => d.id === sp.dep) ?? departments[0];
  const all = await db.ticket.findMany({ where: { AND: [ticketWhere(user), { departmentId: dep.id, OR: [{ status: { not: "CLOSED" } }, { closedAt: { gte: startOf(addDays(today, -7), zone) } }] }] }, include: TICKET_INCLUDE, orderBy: [{ neededBy: "asc" }, { urgent: "desc" }, { openedAt: "asc" }] });
  const waiting = all.filter((t) => t.status !== "CLOSED"), people = [...new Map(waiting.map((t) => [t.assignee.id, t.assignee])).values()].sort((a, b) => a.name.localeCompare(b.name)), who = people.find((p) => p.id === sp.who);
  const rows = all.filter((t) => !who || t.assigneeId === who.id), left = rows.filter((t) => t.status !== "CLOSED"), late = left.filter((t) => t.neededBy < today).length, now = left.filter((t) => t.neededBy.getTime() === today.getTime()).length;
  const href = (p: { dep?: string; who?: string }) => `/tickets/department?${new URLSearchParams(Object.entries({ dep: departments.length > 1 ? dep.id : "", ...p }).filter(([, v]) => v))}`;
  const column = (title: string, list: TicketRow[], none: string) => (
    <section aria-label={title}>
      <h2 className="flex items-center justify-between font-semibold text-slate-900">{title}<span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">{list.length}</span></h2>
      <ul className="mt-3 space-y-3">
        {list.map((t) => (
          <li key={t.id}><Link href={`/tickets/${t.id}`} className="block rounded-xl border border-slate-200 bg-white p-4 text-sm hover:border-blue-300">
            <span className="block font-semibold text-slate-900">{t.title} {t.urgent && t.status !== "CLOSED" && <Urgent />} {t.isPrivate && <Private />}</span>
            <span className="block text-slate-500">{t.number} · {t.closedAt ? `opened ${shortDay(dayOf(t.openedAt, zone))}, closed ${shortDay(dayOf(t.closedAt, zone))}` : t.createdBy.name}</span>
            <span className="mt-3 flex items-center justify-between gap-2"><span className={t.assignee.isActive ? "text-slate-700" : "font-medium text-red-700"}>{t.assignee.name}{!t.assignee.isActive && " left, please give it to somebody"}</span>{t.closedAt ? <span className="whitespace-nowrap text-green-700">{duration(tookMs(t))}</span> : <Needed by={t.neededBy} today={today} />}</span>
          </Link></li>
        ))}
        {!list.length && <li className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">{none}</li>}
      </ul>
    </section>
  );
  return (
    <div className="max-w-6xl space-y-5">
      <TicketHeader access={access} active="department" intro={`Everything that ${dep.name} has to do, for the daily check.`}>{access.create && <Link href="/tickets/new" className={primary}>New ticket</Link>}</TicketHeader>
      <Notice msg={sp.msg} error={sp.error} />
      {departments.length > 1 && <div className="flex flex-wrap gap-2">{departments.map((d) => <Chip key={d.id} href={href({ dep: d.id })} on={d.id === dep.id}>{d.name}</Chip>)}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2"><Chip href={href({})} on={!who}>Everybody {waiting.length}</Chip>{people.map((p) => <Chip key={p.id} href={href({ who: p.id })} on={p.id === who?.id}>{p.name} {waiting.filter((t) => t.assigneeId === p.id).length}</Chip>)}</div>
        <p className="flex gap-2 text-xs font-medium">{late > 0 && <span className="rounded-full bg-red-50 px-2.5 py-1 text-red-700">{late} late</span>}{now > 0 && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">{now} for today</span>}{!late && !now && left.length > 0 && <span className="rounded-full bg-green-50 px-2.5 py-1 text-green-700">Nothing late</span>}</p>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-3">
        {column("Open", rows.filter((t) => t.status === "OPEN"), "Nothing new.")}
        {column("In progress", rows.filter((t) => t.status === "IN_PROGRESS"), "Nobody is working on a ticket.")}
        {column("Closed, last 7 days", rows.filter((t) => t.status === "CLOSED" && daysBetween(dayOf(t.closedAt!, zone), today) <= 7).sort((a, b) => b.closedAt!.getTime() - a.closedAt!.getTime()), "Nothing closed yet.")}
      </div>
    </div>
  );
}
