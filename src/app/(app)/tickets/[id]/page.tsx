import Link from "next/link";
import { notFound } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { formatDate, isoDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { canOpenPO } from "@/lib/po";
import { clock, dayOf, duration, local, OTHER, tookMs } from "@/lib/ticket-rules";
import { canWork, deskPeople, departmentOf, findTicket, openDesks, requireTickets, ticketSettings, todayAt } from "@/lib/tickets";
import { changeNeededBy, giveTicket, moveTicket, startTicket } from "../actions";
import { card, field, Needed, Notice, primary, Private, secondary, Urgent } from "../ui";
import { Answer } from "./close-form";

const DID: Record<string, string> = { started: "started work.", given: "gave the ticket", moved: "moved the ticket", changed: "changed", reopened: "opened the ticket again:", closed: "closed the ticket." };

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const { user } = await requireTickets(), { id } = await params, sp = await searchParams, t = await findTicket(user, id);
  if (!t) notFound();
  const settings = await ticketSettings(t.companyId), zone = settings.timeZone, today = todayAt(settings), work = canWork(user, t), own = t.createdById === user.id, closed = t.status === "CLOSED";
  const [events, people, desks, poLink] = await Promise.all([
    db.ticketEvent.findMany({ where: { ticketId: id }, orderBy: { createdAt: "asc" }, include: { user: { select: { id: true, name: true } }, files: { select: { id: true, fileName: true, mime: true } } } }),
    work && !closed ? deskPeople(t) : [], work && !closed ? openDesks(t.companyId) : [], t.po ? canOpenPO(user, t.po.id) : false,
  ]);
  const at = (d: Date) => `${formatDate(dayOf(d, zone))}, ${clock(local(d, zone).minutes)}`, from = departmentOf(t);
  const steps = [
    { name: "Open", on: t.status === "OPEN", done: t.status !== "OPEN", note: at(t.openedAt) },
    { name: "In progress", on: t.status === "IN_PROGRESS", done: closed && !!t.startedAt, note: t.startedAt ? at(t.startedAt) : closed ? "not needed" : "not started yet" },
    { name: "Closed", on: false, done: closed, note: t.closedAt ? `${at(t.closedAt)}, after ${duration(tookMs(t))}` : "not yet" },
  ];
  const hears = [...new Map([t.createdBy, t.assignee].filter((p) => p.id !== user.id && p.isActive).map((p) => [p.id, p.name])).values()];
  const other = people.filter((p) => p.id !== t.assigneeId), elsewhere = desks.filter((d) => d.departmentId !== t.departmentId);
  const row = (label: string, children: React.ReactNode) => <div className="space-y-1 py-3 first:pt-0 last:pb-0"><dt className="text-xs text-slate-500">{label}</dt><dd className="text-slate-900">{children}</dd></div>;
  const change = (label: string, children: React.ReactNode) => <details className="mt-1"><summary className="cursor-pointer text-sm font-medium text-blue-700 hover:underline">{label}</summary><div className="mt-2 space-y-2">{children}</div></details>;
  const hidden = <input type="hidden" name="id" value={id} />;

  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/tickets" className="text-sm text-blue-700 hover:underline">← Tickets</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{t.title}</h1><p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">{t.number} · {t.issue?.name ?? OTHER} · from {t.createdBy.name}{from && `, ${from}`} {t.urgent && <Urgent />} {t.isPrivate && <Private />}</p></div>
        {work && t.status === "OPEN" && <form action={startTicket}>{hidden}<SubmitButton className={primary}>{t.assigneeId === user.id ? "Start work" : "Take it and start work"}</SubmitButton></form>}
      </div>
      <Notice msg={sp.msg} error={sp.error} />
      <ol className={`${card} grid gap-4 sm:grid-cols-3`}>
        {steps.map((s) => <li key={s.name} aria-current={s.on ? "step" : undefined} className={`border-t-4 pt-2 ${s.done ? "border-green-600" : s.on ? "border-blue-700" : "border-slate-200"}`}><span className={`block text-sm font-semibold ${s.on ? "text-blue-700" : s.done ? "text-slate-900" : "text-slate-500"}`}>{s.done && "✓ "}{s.name}</span><span className="block text-xs text-slate-500">{s.note}</span></li>)}
      </ol>
      {closed && <p className={`rounded-xl border px-4 py-3 text-sm text-slate-800 ${t.solved === false ? "border-amber-200 bg-amber-50" : "border-green-200 bg-green-50"}`}>{t.solved !== null && <b className="font-semibold">{t.solved ? "Solved: " : "Not solved: "}</b>}{t.solution}</p>}
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_18rem]">
        <section className={`${card} min-w-0 space-y-4`} aria-label="Messages and history">
          <ul className="space-y-4 text-sm">
            {events.map((e) => {
              const talk = e.kind === "message" || e.kind === "opened", said = e.kind === "opened" ? t.description : e.text;
              return (
                <li key={e.id}>
                  {talk ? <><span className="font-semibold text-slate-900">{e.user.name}</span> <span className="text-xs text-slate-500">{at(e.createdAt)}</span>{said ? <p className="whitespace-pre-wrap break-words text-slate-800">{said}</p> : e.kind === "opened" && <p className="text-slate-500">opened the ticket.</p>}</>
                    : <p className="break-words text-slate-500"><span className="text-xs">{at(e.createdAt)}</span> · {e.user.name} {DID[e.kind]}{e.text && ` ${e.text}`}{e.kind === "given" && !/[.!?]$/.test(e.text ?? "") && "."}</p>}
                  {e.files.length > 0 && <span className="mt-2 flex flex-wrap gap-2">{e.files.map((f) => (
                    <a key={f.id} href={`/tickets/files/${f.id}`} target="_blank" rel="noreferrer" className="block w-36 overflow-hidden rounded-lg border border-slate-200 text-xs text-blue-700 hover:border-blue-300">
                      {/* eslint-disable-next-line @next/next/no-img-element -- private file behind a permission check, not a static asset */}
                      {f.mime.startsWith("image/") ? <img src={`/tickets/files/${f.id}`} alt="" className="h-24 w-full bg-slate-50 object-cover" /> : <span className="flex h-24 items-center justify-center bg-slate-50 text-slate-500">PDF</span>}<span className="block truncate px-2 py-1">{f.fileName}</span>
                    </a>))}</span>}
                </li>
              );
            })}
          </ul>
          <Answer key={`${t.status}-${events.length}`} id={id} closed={closed} canClose={work && !closed} notNeeded={own && !work} canReopen={closed && (own || work)} hears={hears.length ? `${hears.join(" and ")} ${hears.length === 1 ? "gets" : "get"} an email.` : ""} />
        </section>
        <aside className={card}>
          <dl className="divide-y divide-slate-100 text-sm">
            {row("Responsible", <><span className="font-semibold">{t.assignee.name}</span>{!t.assignee.isActive && !closed && <span className="block text-red-700">has left. Please give the ticket to somebody.</span>}
              {other.length > 0 && change("Give to a colleague", <form action={giveTicket} className="space-y-2">{hidden}<select name="userId" required defaultValue="" aria-label="Colleague" className={field}><option value="">Choose…</option>{other.map((p) => <option key={p.id} value={p.id}>{p.id === user.id ? `${p.name} (me)` : p.name}</option>)}</select><input name="text" maxLength={1000} placeholder="A short note (if you like)" aria-label="Note" className={field} /><SubmitButton className={secondary}>Give</SubmitButton></form>)}</>)}
            {row("Department", <>{t.department.name}{elsewhere.length > 0 && change("Wrong department? Move it", <form action={moveTicket} className="space-y-2">{hidden}<select name="departmentId" required defaultValue="" aria-label="Department" className={field}><option value="">Choose…</option>{elsewhere.map((d) => <option key={d.departmentId} value={d.departmentId}>{d.department.name}, {d.responsible!.name}</option>)}</select><input name="text" maxLength={1000} placeholder="A short note (if you like)" aria-label="Note" className={field} /><SubmitButton className={secondary}>Move</SubmitButton></form>)}</>)}
            {row("Needed by", <><Needed by={t.neededBy} today={today} closed={closed} />{!closed && (work || own) && change("Change", <form action={changeNeededBy} className="space-y-2">{hidden}<DateInput name="neededBy" required min={isoDate(today)} defaultValue={isoDate(t.neededBy < today ? today : t.neededBy)} aria-label="Needed by" className={field} /><SubmitButton className={secondary}>Save</SubmitButton></form>)}</>)}
            {t.po && row("Purchase order", poLink ? <Link href={`/purchase-orders/${t.po.id}`} className="font-medium text-blue-700 hover:underline">{t.po.number}</Link> : t.po.number)}
            {row("Opened", at(t.openedAt))}
            {row("Closed", t.closedAt ? at(t.closedAt) : "Not yet")}
          </dl>
        </aside>
      </div>
    </div>
  );
}
