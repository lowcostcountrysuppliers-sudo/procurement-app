import Link from "next/link";
import { redirect } from "next/navigation";
import { average, dayOf, duration, monthName, periodAt, periodName, shortDay, tookMs } from "@/lib/ticket-rules";
import { mayRead, reportChoice, requireTickets, ticketReport, todayAt } from "@/lib/tickets";
import { card, Chip, secondary, TicketHeader } from "../ui";

const OPENED = "#2a78d6", CLOSED = "#1baf7a", BAR = 120;
const took = (ms: number | null) => (ms === null ? "–" : duration(ms));

export default async function TicketReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { user, access, settings } = await requireTickets(), choice = await reportChoice(access, settings, await searchParams);
  if (!choice) redirect("/tickets");
  const { by, at, allowed, department, departments } = choice, zone = settings.timeZone, today = todayAt(settings);
  const r = await ticketReport(access.companyId, departments, by, at, zone), n = r.now, now = periodAt(by, today);
  const word = by === "week" ? "week" : "month", when = n.running ? "now" : `at the end of the ${word}`, before = `${n.running && r.period.key === now.key ? "last" : "the"} ${word}${n.running ? "" : " before"}`;
  const query = (p: Record<string, string | undefined>) => `?${new URLSearchParams(Object.entries({ by, p: r.period.key, dep: department?.id, ...p }).filter((e): e is [string, string] => !!e[1]))}`;
  const choices = Array.from({ length: by === "week" ? 53 : 24 }, (_, i) => periodAt(by, today, -i));
  if (!choices.some((c) => c.key === r.period.key)) choices.push(r.period);
  const top = Math.max(1, ...r.periods.flatMap((p) => [p.opened.length, p.closed.length]));
  const closed = n.closed.toSorted((a, b) => b.closedAt!.getTime() - a.closedAt!.getTime()), th = "whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium", td = "py-2.5 pr-4 text-right tabular-nums";
  const tile = (label: string, value: string, note: string, red = false) => <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-0.5 text-2xl font-semibold tabular-nums text-slate-900">{value}</p><p className={`text-xs ${red ? "font-medium text-red-700" : "text-slate-500"}`}>{note}</p></div>;

  return (
    <div className="max-w-5xl space-y-5">
      <TicketHeader access={access} active="report" intro={settings.mondayReport ? "You also get the report of last week by email every Monday morning." : "How many tickets, and how long they take."}><a href={`/tickets/report/export${query({})}`} className={secondary}>Download Excel</a></TicketHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2"><Chip href={query({ by: "week", p: by === "week" ? r.period.key : undefined })} on={by === "week"}>Per week</Chip><Chip href={query({ by: "month", p: r.period.key })} on={by === "month"}>Per month</Chip></div>
        <form className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="by" value={by} />
          <Link href={query({ p: periodAt(by, r.period.from, -1).key })} aria-label={`The ${word} before`} className={secondary}>‹</Link>
          <select name="p" key={r.period.key} defaultValue={r.period.key} aria-label={by === "week" ? "Week" : "Month"} className="rounded-lg border border-slate-300 bg-white px-3 py-2">{choices.map((c) => <option key={c.key} value={c.key}>{periodName(by, c)}{c.key === now.key ? ` (this ${word})` : ""}</option>)}</select>
          {r.period.key < now.key ? <Link href={query({ p: periodAt(by, r.period.from, 1).key })} aria-label={`The next ${word}`} className={secondary}>›</Link> : <span aria-hidden className={`${secondary} opacity-40`}>›</span>}
          {allowed.length > 1 && <select name="dep" key={department?.id ?? "all"} defaultValue={department?.id ?? ""} aria-label="Department" className="rounded-lg border border-slate-300 bg-white px-3 py-2"><option value="">{access.admin ? "All departments" : "All my departments"}</option>{allowed.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
          <button className={secondary}>Show</button>
        </form>
      </div>
      <h2 className="font-semibold text-slate-900">{periodName(by, r.period)}{n.running && ", so far"}{department ? ` · ${department.name}` : allowed.length === 1 ? ` · ${allowed[0].name}` : ""}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {tile("Opened", String(n.opened.length), `${r.before.opened.length} ${before}`)}
        {tile("Closed", String(n.closed.length), `${r.before.closed.length} ${before}`)}
        {tile("Average time to close", took(n.average), n.closed.length ? `${took(r.before.average)} ${before}` : "nothing closed")}
        {tile("Open, not started", String(n.open), when)}
        {tile("In progress", String(n.inProgress), when)}
      </div>
      {n.late > 0 && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{n.late === 1 ? "1 of these tickets" : `${n.late} of these tickets`} {n.running ? (n.late === 1 ? "is" : "are") : n.late === 1 ? "was" : "were"} late {when}.{access.admin && n.running && <> <Link href={`/tickets?${new URLSearchParams({ tab: "all", show: "late", ...(department ? { dep: department.id } : {}) })}`} className="font-semibold underline">Show</Link></>}</p>}

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">Opened and closed per {word}</h2><p className="flex gap-4 text-xs text-slate-600">{[[OPENED, "Opened"], [CLOSED, "Closed"]].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-3 rounded-sm" style={{ background: c }} />{l}</span>)}</p></div>
        <div className="relative mt-4 overflow-x-auto">
          <ul className="flex min-w-[34rem]">
            {r.periods.map((p) => (
              <li key={p.key} className="flex-1 text-center text-xs" title={`${periodName(by, p)}: ${p.opened.length} opened, ${p.closed.length} closed, average ${took(p.average)}`}>
                <span className="flex items-end justify-center gap-0.5 border-b border-slate-300 hover:bg-slate-50" style={{ height: BAR + 20 }}>
                  {[[p.opened.length, OPENED, "opened"], [p.closed.length, CLOSED, "closed"]].map(([v, c, l]) => <span key={l} className="w-6 tabular-nums text-slate-700"><span className="block">{v}<span className="sr-only"> {l}</span></span><span aria-hidden className="block rounded-t" style={{ background: c as string, height: (Number(v) / top) * BAR }} /></span>)}
                </span>
                <span className={`mt-1.5 block whitespace-nowrap ${p.key === r.period.key ? "font-semibold text-slate-900" : "text-slate-500"}`}>{by === "week" ? shortDay(p.from) : p.from.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })}</span>
              </li>
            ))}
          </ul>
        </div>
        {by === "week" && <p className="mt-2 text-xs text-slate-500">Each date is the Monday of the week.</p>}
      </section>

      <section className={`${card} overflow-x-auto`}>
        <h2 className="mb-3 font-semibold text-slate-900">By department</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr><th className={th}>Department</th>{["Opened", "Closed", "Average to close", "Open", "In progress", "Late"].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {r.byDepartment.map((d) => <tr key={d.id}><td className="py-2.5 pr-4 font-medium text-slate-900">{allowed.length > 1 && !department ? <Link href={query({ dep: d.id })} className="text-blue-700 hover:underline">{d.name}</Link> : d.name}</td><td className={td}>{d.opened.length}</td><td className={td}>{d.closed.length}</td><td className={td}>{took(d.average)}</td><td className={td}>{d.open}</td><td className={td}>{d.inProgress}</td><td className={`${td} ${d.late ? "font-semibold text-red-700" : ""}`}>{d.late}</td></tr>)}
            {r.byDepartment.length > 1 && <tr className="font-semibold text-slate-900"><td className="py-2.5 pr-4">All</td><td className={td}>{n.opened.length}</td><td className={td}>{n.closed.length}</td><td className={td}>{took(n.average)}</td><td className={td}>{n.open}</td><td className={td}>{n.inProgress}</td><td className={td}>{n.late}</td></tr>}
            {!r.byDepartment.length && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No tickets in this {word}.</td></tr>}
          </tbody>
        </table>
        {r.byDepartment.length > 0 && <p className="mt-2 text-xs text-slate-500">Open, In progress and Late: {n.running ? "as it is now" : when}.</p>}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 md:grid-cols-2">
        <section className={`${card} min-w-0 overflow-x-auto`}>
          <h2 className="mb-3 font-semibold text-slate-900">Per month</h2>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500"><tr><th className={th}>Month</th>{["Opened", "Closed", "Average to close"].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{r.months.map((m) => <tr key={m.key}><td className="py-2.5 pr-4">{monthName(m.from)}{m.running && <span className="text-slate-500">, so far</span>}</td><td className={td}>{m.opened.length}</td><td className={td}>{m.closed.length}</td><td className={td}>{took(m.average)}</td></tr>)}</tbody>
          </table>
        </section>
        <section className={card}>
          <h2 className="mb-3 font-semibold text-slate-900">What people needed help with</h2>
          {r.issues.length ? <ul className="space-y-2 text-sm">{r.issues.slice(0, 10).map((i) => <li key={`${i.department}${i.name}`} className="flex items-baseline justify-between gap-3"><span>{i.name} <span className="text-slate-500">· {i.department}</span></span><span className="font-semibold tabular-nums">{i.n}</span></li>)}</ul> : <p className="text-sm text-slate-500">No tickets were opened in this {word}.</p>}
        </section>
      </div>

      <section className={`${card} overflow-x-auto`}>
        <h2 className="mb-3 font-semibold text-slate-900">Tickets closed in this {word}</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>{["Ticket", "Department", "Responsible", "Opened", "Closed", "Time to close"].map((h, i) => <th key={h} className={`${th} ${i === 5 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {closed.map((t) => <tr key={t.id} className="align-top"><td className="py-2.5 pr-4">{mayRead(user.id, t) ? <Link href={`/tickets/${t.id}`} className="font-semibold text-blue-700 hover:underline">{t.title}</Link> : <span className="font-semibold text-slate-900">Private ticket</span>}<span className="block text-slate-500">{t.number}{t.solved === false && " · not solved"}{t.solved === null && " · no longer needed"}</span></td><td className="py-2.5 pr-4">{t.department.name}</td><td className="py-2.5 pr-4">{t.assignee.name}</td><td className="whitespace-nowrap py-2.5 pr-4">{shortDay(dayOf(t.openedAt, zone))}</td><td className="whitespace-nowrap py-2.5 pr-4">{shortDay(dayOf(t.closedAt!, zone))}</td><td className={`${td} whitespace-nowrap font-semibold text-slate-900`}>{duration(tookMs(t))}</td></tr>)}
            {closed.length > 1 && <tr className="font-semibold text-slate-900"><td colSpan={5} className="py-2.5 pr-4">Average</td><td className={td}>{took(average(closed))}</td></tr>}
            {!closed.length && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No ticket was closed in this {word}.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
