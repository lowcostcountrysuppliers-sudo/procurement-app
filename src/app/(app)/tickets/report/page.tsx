import Link from "next/link";
import { redirect } from "next/navigation";
import { average, dayOf, daysBetween, daysText, duration, monthName, OTHER, periodAt, periodName, shortDay, tookMs, type Period } from "@/lib/ticket-rules";
import { mayRead, reportChoice, requireTickets, ticketReport, todayAt } from "@/lib/tickets";
import { Messages, type Message } from "../../spend/charts";
import { card, Chip, secondary, TicketHeader } from "../ui";
import { AverageLine, Bars, DARK, Legend, LIGHT, Pairs, Ring, speed, Waiting, WAITING, type Pair } from "./charts";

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
  const closed = n.closed.toSorted((a, b) => b.closedAt!.getTime() - a.closedAt!.getTime()), th = "whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium", td = "py-2.5 pr-4 text-right tabular-nums";
  const pair = (kind: "week" | "month") => (p: Period & { opened: unknown[]; closed: unknown[]; average: number | null }): Pair => ({ key: p.key, label: kind === "week" ? shortDay(p.from) : p.from.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }), name: kind === "week" ? periodName("week", p) : monthName(p.from), opened: p.opened.length, closed: p.closed.length, average: p.average, href: query({ by: kind, p: p.key }), on: kind === by && p.key === r.period.key });
  const points = r.periods.map(pair(by)), months = r.months.map(pair("month")).reverse(), waiting = n.open + n.inProgress, solved = n.closed.filter((t) => t.solved).length;
  const slowest = Math.max(1, ...r.byDepartment.map((d) => d.average ?? 0)), busiest = Math.max(1, ...r.byDepartment.flatMap((d) => [d.opened.length, d.closed.length])), fullest = Math.max(1, ...r.byDepartment.map((d) => d.open + d.inProgress)), longest = Math.max(1, ...closed.map(tookMs));
  const old = r.before.average, faster = n.average !== null && old !== null && Math.abs(n.average - old) > old / 10 ? n.average < old : null, problem = r.issues.find((i) => i.name !== "Private" && i.name !== OTHER);
  const lateHref = access.admin ? `/tickets?${new URLSearchParams({ tab: "all", show: "late", ...(department ? { dep: department.id } : {}) })}` : "/tickets/department";
  const messages: Message[] = [
    ...(n.late ? [{ icon: "!", tone: "red" as const, big: `${n.late} late`, text: `${n.late === 1 ? "ticket" : "tickets"} waiting longer than agreed, ${when}.`, link: n.running ? "Show tickets" : "Show departments", href: n.running ? lateHref : "#departments" }] : []),
    ...(faster === null ? [] : [{ icon: faster ? "↘" : "↗", tone: faster ? "green" as const : "amber" as const, big: `${duration(Math.abs(n.average! - old!))} ${faster ? "faster" : "slower"}`, text: `on average than ${before}.`, link: "Show the time to close", href: "#time" }]),
    ...(problem && problem.n > 1 && r.issues.every((i) => i === problem || i.n < problem.n) ? [{ icon: "≡", tone: "blue" as const, big: problem.name, text: `is the most common problem, with ${problem.n} tickets for ${problem.department}.`, link: "Show all problems", href: "#problems" }] : []),
  ];
  const late = (t: (typeof closed)[number]) => daysBetween(t.neededBy, dayOf(t.closedAt!, zone));
  const inBar = (value: number, top: number, color: string, text: string) => <span className="flex items-center gap-2"><span aria-hidden className="block h-3 min-w-0 flex-1"><span className="block h-3 rounded-r" style={{ background: color, width: `${(value / top) * 100}%` }} /></span><span className="w-20 shrink-0 whitespace-nowrap text-right tabular-nums">{text}</span></span>;

  return (
    <div className="max-w-6xl space-y-5">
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
      <section className="flex flex-col gap-6 rounded-3xl bg-[#0c2a52] p-6 text-white lg:flex-row lg:items-center">
        <div className="flex gap-8 lg:w-44 lg:shrink-0 lg:flex-col lg:gap-4">
          {([["Opened", n.opened.length, r.before.opened.length], ["Closed", n.closed.length, r.before.closed.length]] as const).map(([label, value, was]) => <div key={label}><p className="text-sm text-blue-200">{label}</p><p className="text-4xl font-bold tabular-nums tracking-tight">{value}</p><p className="text-xs text-blue-200">{was} {before}</p></div>)}
        </div>
        <div className="min-w-0 flex-1"><div className="mb-2 flex flex-wrap justify-between gap-2"><h3 className="text-sm font-semibold">Per {word}</h3><Legend dark items={[[DARK.opened, "Opened"], [DARK.closed, "Closed"]]} /></div><Pairs dark points={points} />{by === "week" && <p className="mt-2 text-xs text-blue-200">Each date is the Monday of the week.</p>}</div>
        <div className="flex justify-center gap-2">
          <Ring part={n.onTime} all={n.closed.length} label="Closed on time" note={`${n.onTime} of ${n.closed.length}`} color={DARK.closed} />
          <Ring part={solved} all={n.closed.length} label="Solved" note={`${solved} of ${n.closed.length}`} color={DARK.closed} />
        </div>
      </section>
      {messages.length > 0 && <section><h2 className="mb-2 font-semibold text-slate-900">What stands out</h2><Messages items={messages} /></section>}

      <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
        <section className={card}>
          <h2 className="font-semibold text-slate-900">Waiting {when}</h2>
          <div className="mt-3 flex gap-8">
            {([["Open, not started", n.open, WAITING.open], ["In progress", n.inProgress, WAITING.progress]] as const).map(([label, value, color]) => <div key={label}><p className="text-3xl font-bold tabular-nums text-slate-900">{value}</p><p className="flex items-center gap-1.5 text-sm text-slate-600"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: color }} />{label}</p></div>)}
          </div>
          <div className="mt-4">{waiting ? <Waiting open={n.open} progress={n.inProgress} top={waiting} thick /> : <p className="text-sm text-slate-500">Nothing is waiting.</p>}</div>
          {waiting > 0 && <p className={`mt-2 text-sm ${n.late ? "font-medium text-red-700" : "text-slate-600"}`}>{n.late ? `${n.late} of ${waiting} late` : "None of them late"}</p>}
        </section>
        <section className={card}>
          <h2 className="mb-3 font-semibold text-slate-900">How fast tickets were closed</h2>
          {closed.length ? <Bars rows={speed(closed.map(tookMs))} color={LIGHT.closed} /> : <p className="text-sm text-slate-500">No ticket was closed in this {word}.</p>}
        </section>
        <section id="time" className={`${card} scroll-mt-4`}>
          <h2 className="font-semibold text-slate-900">Average time to close</h2>
          <p className="mb-2 mt-1 text-sm text-slate-600"><span className="text-2xl font-bold text-slate-900">{took(n.average)}</span>{n.closed.length ? old === null ? `, nothing was closed ${before}` : `, ${took(old)} ${before}` : ""}</p>
          {points.some((p) => p.average !== null) ? <AverageLine points={points} /> : <p className="text-sm text-slate-500">You see a line here as soon as tickets are closed.</p>}
        </section>
        <section id="problems" className={`${card} scroll-mt-4`}>
          <h2 className="mb-3 font-semibold text-slate-900">What people needed help with</h2>
          {r.issues.length ? <Bars rows={r.issues.slice(0, 7).map((i) => ({ key: `${i.department}${i.name}`, label: i.name, note: i.department, value: i.n }))} color={LIGHT.opened} /> : <p className="text-sm text-slate-500">No tickets were opened in this {word}.</p>}
          {r.issues.length > 7 && <details className="mt-3"><summary className="w-fit cursor-pointer text-sm text-blue-700 hover:underline">Show {r.issues.length - 7} more</summary><ul className="mt-2 space-y-1 text-sm">{r.issues.slice(7).map((i) => <li key={`${i.department}${i.name}`} className="flex justify-between gap-3"><span>{i.name} <span className="text-slate-500">· {i.department}</span></span><span className="font-semibold tabular-nums">{i.n}</span></li>)}</ul></details>}
        </section>
      </div>

      <section id="departments" className={`${card} relative scroll-mt-4 overflow-x-auto`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">By department</h2><Legend items={[[LIGHT.opened, "Opened"], [LIGHT.closed, "Closed and time to close"], [WAITING.open, "Open"], [WAITING.progress, "In progress"]]} /></div>
        <table className="w-full min-w-[48rem] table-fixed text-left text-sm">
          <thead className="text-xs text-slate-500"><tr><th className={`${th} w-1/5`}>Department</th><th className={th}>Opened and closed</th><th className={th}>Average to close</th><th className={th}>Waiting</th><th className={`${th} w-14 text-right`}>Late</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {r.byDepartment.map((d) => <tr key={d.id}><td className="break-words py-3 pr-4 font-medium text-slate-900">{allowed.length > 1 && !department ? <Link href={query({ dep: d.id })} className="text-blue-700 hover:underline">{d.name}</Link> : d.name}</td><td className="space-y-1 py-3 pr-6">{inBar(d.opened.length, busiest, LIGHT.opened, `${d.opened.length} opened`)}{inBar(d.closed.length, busiest, LIGHT.closed, `${d.closed.length} closed`)}</td><td className="py-3 pr-6">{d.average === null ? <span className="text-slate-500">nothing closed</span> : inBar(d.average, slowest, LIGHT.closed, took(d.average))}</td><td className="py-3 pr-6">{d.open + d.inProgress ? <><Waiting open={d.open} progress={d.inProgress} top={fullest} /><span className="mt-1 block text-xs text-slate-600">{d.open} open, {d.inProgress} in progress</span></> : <span className="text-slate-500">nothing</span>}</td><td className={`${td} ${d.late ? "font-semibold text-red-700" : ""}`}>{d.late}</td></tr>)}
            {r.byDepartment.length > 1 && <tr className="font-semibold text-slate-900"><td className="py-3 pr-4">All</td><td className="py-3 pr-6">{n.opened.length} opened, {n.closed.length} closed</td><td className="py-3 pr-6">{took(n.average)}</td><td className="py-3 pr-6">{n.open} open, {n.inProgress} in progress</td><td className={td}>{n.late}</td></tr>}
            {!r.byDepartment.length && <tr><td colSpan={5} className="py-8 text-center text-slate-500">No tickets in this {word}.</td></tr>}
          </tbody>
        </table>
        {r.byDepartment.length > 0 && <p className="mt-2 text-xs text-slate-500">Waiting and Late: {n.running ? "as it is now" : when}.</p>}
      </section>

      {by === "week" && <section className={card}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">The last 6 months</h2><Legend items={[[LIGHT.opened, "Opened"], [LIGHT.closed, "Closed"]]} /></div>
        <Pairs points={months} />
      </section>}

      <section className={`${card} overflow-x-auto`}>
        <h2 className="mb-3 font-semibold text-slate-900">Tickets closed in this {word}</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>{["Ticket", "Department", "Responsible", "Opened", "Closed", "Time to close"].map((h, i) => <th key={h} className={`${th} ${i === 5 ? "min-w-48 text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {closed.map((t) => <tr key={t.id} className="align-top"><td className="min-w-40 py-2.5 pr-4">{mayRead(user.id, t) ? <Link href={`/tickets/${t.id}`} className="font-semibold text-blue-700 hover:underline">{t.title}</Link> : <span className="font-semibold text-slate-900">Private ticket</span>}<span className="block text-slate-500">{t.number}{t.solved === false && " · not solved"}{t.solved === null && " · no longer needed"}</span></td><td className="py-2.5 pr-4">{t.department.name}</td><td className="py-2.5 pr-4">{t.assignee.name}</td><td className="whitespace-nowrap py-2.5 pr-4">{shortDay(dayOf(t.openedAt, zone))}</td><td className="whitespace-nowrap py-2.5 pr-4">{shortDay(dayOf(t.closedAt!, zone))}</td><td className="w-56 py-2.5">{inBar(tookMs(t), longest, LIGHT.closed, duration(tookMs(t)))}{late(t) > 0 && <span className="block text-right text-xs font-medium text-red-700">{daysText(late(t))} late</span>}</td></tr>)}
            {closed.length > 1 && <tr className="font-semibold text-slate-900"><td colSpan={5} className="py-2.5 pr-4">Average</td><td className={td}>{took(average(closed))}</td></tr>}
            {!closed.length && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No ticket was closed in this {word}.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
