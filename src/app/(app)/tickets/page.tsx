import Link from "next/link";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { clock, dayOf, duration, local, OTHER, tookMs } from "@/lib/ticket-rules";
import { departmentOf, requireTickets, TICKET_INCLUDE, ticketWhere, todayAt } from "@/lib/tickets";
import type { Prisma } from "@/generated/prisma/client";
import { card, Chip, Needed, Notice, primary, Private, secondary, Status, TicketHeader, Urgent } from "./ui";

const PAGE = 100;
export default async function TicketsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { user, access, settings } = await requireTickets(), sp = await searchParams, today = todayAt(settings);
  // Employees who do not work on tickets start with the ones they opened, unless somebody gave them one.
  const given = access.team.length ? 1 : await db.ticket.count({ where: { assigneeId: user.id } });
  const tab = sp.tab === "all" && access.admin ? "all" as const : sp.tab === "mine" || !given ? "mine" as const : "me" as const;
  const q = (sp.q ?? "").trim().slice(0, 100), c = { contains: q, mode: "insensitive" as const };
  const departments = tab === "all" ? await db.department.findMany({ where: { companyId: access.companyId, ticketDesk: { isNot: null } }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [], dep = departments.find((d) => d.id === sp.dep)?.id;
  const base: Prisma.TicketWhereInput = { AND: [
    ticketWhere(user), tab === "me" ? { assigneeId: user.id } : tab === "mine" ? { createdById: user.id } : { companyId: access.companyId, ...(dep ? { departmentId: dep } : {}) },
    q ? { OR: [{ number: c }, { title: c }, { description: c }, { solution: c }, { issue: { name: c } }, { createdBy: { name: c } }, { assignee: { name: c } }, { department: { name: c } }, { po: { number: c } }] } : {},
  ] };
  const waiting = { status: { not: "CLOSED" } } satisfies Prisma.TicketWhereInput;
  const SHOWS = [["waiting", "Not closed", waiting], ["late", "Late", { ...waiting, neededBy: { lt: today } }], ["open", "Open", { status: "OPEN" }], ["progress", "In progress", { status: "IN_PROGRESS" }], ["closed", "Closed", { status: "CLOSED" }]] as [string, string, Prisma.TicketWhereInput][];
  const show = SHOWS.find((s) => s[0] === sp.show) ?? SHOWS[0], closed = show[0] === "closed", page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const [counts, rows] = await Promise.all([
    Promise.all(SHOWS.map((s) => db.ticket.count({ where: { AND: [base, s[2]] } }))),
    db.ticket.findMany({ where: { AND: [base, show[2]] }, include: TICKET_INCLUDE, take: PAGE, skip: (page - 1) * PAGE, orderBy: closed ? [{ closedAt: "desc" }] : [{ neededBy: "asc" }, { urgent: "desc" }, { openedAt: "asc" }] }),
  ]);
  const total = counts[SHOWS.indexOf(show)], keep = (over: Record<string, string | undefined>) => `/tickets?${new URLSearchParams(Object.entries({ tab: tab === "me" ? undefined : tab, q, dep, show: show[0], ...over }).filter((e): e is [string, string] => !!e[1]))}`;
  const nobody = access.admin && !(await db.ticketDesk.count({ where: { department: { companyId: access.companyId }, responsible: { is: { isActive: true } } } }));
  const heads = ["Ticket", tab === "mine" ? "Goes to" : "From", ...(tab === "all" ? ["Responsible"] : []), "Needed by", closed ? "Took" : "Status", closed ? "Closed" : "Opened"];

  return (
    <div className="max-w-5xl space-y-5">
      <TicketHeader access={access} active={tab} intro={tab === "all" ? "Every ticket of your company, except private ones." : "Ask any department for help, and see what is waiting for you."}>{access.create && <Link href="/tickets/new" className={primary}>New ticket</Link>}</TicketHeader>
      <Notice msg={sp.msg} error={sp.error} />
      {nobody && <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-slate-800">First choose who gets the tickets of each department. Until then nobody can open a ticket. <Link href="/settings/tickets" className="font-semibold text-blue-700 hover:underline">Choose the people</Link></p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">{SHOWS.map((s, i) => <Chip key={s[0]} href={keep({ show: s[0] })} on={s === show}>{s[1]} {counts[i]}</Chip>)}</div>
        <form role="search" className="flex w-full flex-wrap gap-2 sm:w-auto">
          {tab !== "me" && <input type="hidden" name="tab" value={tab} />}<input type="hidden" name="show" value={show[0]} />
          {departments.length > 0 && <select name="dep" defaultValue={dep ?? ""} aria-label="Department" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">All departments</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
          <input name="q" type="search" defaultValue={q} placeholder="Search number, title or name" aria-label="Search" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-60 sm:flex-none" /><button className={secondary}>Search</button>
        </form>
      </div>
      <section className={`${card} overflow-x-auto`}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>{heads.map((h) => <th key={h} className="whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((t) => {
              const at = closed ? t.closedAt! : t.openedAt, from = departmentOf(t);
              return (
                <tr key={t.id} className="align-top">
                  <td className="min-w-56 py-3 pr-4"><Link href={`/tickets/${t.id}`} className="font-semibold text-blue-700 hover:underline">{t.title}</Link>{" "}{t.urgent && !closed && <Urgent />} {t.isPrivate && <Private />}<span className="block text-slate-500">{t.number} · {t.issue?.name ?? OTHER}{t.po && ` · ${t.po.number}`}</span></td>
                  <td className="py-3 pr-4">{tab === "mine" ? <>{t.department.name}<span className="block text-slate-500">{t.assignee.name}</span></> : <>{t.createdBy.name}<span className="block text-slate-500">{from ?? "No department"}</span></>}</td>
                  {tab === "all" && <td className="py-3 pr-4">{t.department.name}<span className="block text-slate-500">{t.assignee.name}{!t.assignee.isActive && " (left)"}</span></td>}
                  <td className="py-3 pr-4"><Needed by={t.neededBy} today={today} closed={closed} /></td>
                  <td className="py-3 pr-4">{closed ? <>{duration(tookMs(t))}<span className="block text-slate-500">{t.solved === null ? "No longer needed" : t.solved ? "Solved" : "Not solved"}</span></> : <Status status={t.status} />}</td>
                  <td className="whitespace-nowrap py-3">{formatDate(dayOf(at, settings.timeZone))}<span className="block text-slate-500">{clock(local(at, settings.timeZone).minutes)}</span></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={heads.length} className="py-10 text-center text-slate-500">{q ? "Nothing found. Look under Closed too." : show[0] !== "waiting" ? "No tickets here." : tab === "me" ? "Nothing is waiting for you." : tab === "mine" ? "You have no open tickets. Do you need help? Click \"New ticket\"." : "No tickets are waiting."}</td></tr>}
          </tbody>
        </table>
      </section>
      {total > PAGE && <div className="flex items-center gap-3 text-sm text-slate-600">{page > 1 && <Link href={keep({ page: String(page - 1) })} className={secondary}>Back</Link>}<span>{(page - 1) * PAGE + 1} to {Math.min(total, page * PAGE)} of {total}</span>{page * PAGE < total && <Link href={keep({ page: String(page + 1) })} className={secondary}>Next</Link>}</div>}
      {!closed && rows.length > 1 && <p className="text-sm text-slate-500">Late tickets are always at the top.</p>}
    </div>
  );
}
