import Link from "next/link";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ensureDefaultDepartments } from "@/lib/departments";
import { emailEnabled } from "@/lib/email";
import { clock, daysText, START_ISSUES, TIME_ZONES, zoneName } from "@/lib/ticket-rules";
import { ticketAccess, ticketSettings, ticketsOn } from "@/lib/tickets";
import { SettingsHeader } from "../ui";
import { saveDesk, saveFollowUp } from "./actions";

const card = "rounded-xl border border-slate-200 bg-white p-5", field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal", label = "block text-sm font-medium text-slate-700", save = "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800";

export default async function TicketSettingsPage({ searchParams }: { searchParams: Promise<{ edit?: string; saved?: string; error?: string }> }) {
  const user = await requireUser(), access = ticketsOn(user) ? await ticketAccess(user) : null;
  if (!access?.admin) redirect("/dashboard");
  const sp = await searchParams, { companyId } = access;
  await ensureDefaultDepartments(user.tenantId, [companyId]);
  const [s, departments, people] = await Promise.all([
    ticketSettings(companyId),
    db.department.findMany({ where: { companyId }, orderBy: { name: "asc" }, include: { ticketDesk: { include: { responsible: { select: { id: true, name: true, isActive: true } }, helpers: { select: { user: { select: { id: true, name: true, isActive: true } } } }, issues: { where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { name: true } } } }, _count: { select: { tickets: { where: { status: { not: "CLOSED" } } } } } } }),
    db.user.findMany({ where: { isActive: true, memberships: { some: { companyId } } }, orderBy: { name: "asc" }, select: { id: true, name: true, memberships: { where: { companyId }, select: { department: { select: { name: true } } } } } }),
  ]);
  const edit = departments.find((d) => d.id === sp.edit), d = edit?.ticketDesk, times = [...new Set([...Array.from({ length: 13 }, (_, i) => 360 + i * 30), s.morningAt])].sort((a, b) => a - b);
  const who = (p: (typeof people)[number]) => `${p.name}${p.memberships[0]?.department ? `, ${p.memberships[0].department.name}` : ""}`;
  const tick = (name: string, text: string, on: boolean) => <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" name={name} defaultChecked={on} className="mt-0.5 h-4 w-4" />{text}</label>;
  return (
    <div className="max-w-5xl space-y-5">
      <SettingsHeader title="Tickets" intro="Choose who gets the tickets of each department. Employees only choose the department and never need to know who works there." error={sp.error} saved={sp.saved} />

      {edit && (
        <form key={edit.id} id="edit" action={saveDesk} className={`${card} space-y-5 border-blue-300`}>
          <h2 className="font-semibold text-slate-900">{edit.name}</h2>
          <input type="hidden" name="departmentId" value={edit.id} />
          <div className="grid gap-5 sm:grid-cols-2">
            <label className={label}>Responsible person<select name="responsibleId" defaultValue={d?.responsible?.isActive ? d.responsible.id : ""} className={field}><option value="">Nobody, no new tickets</option>{people.map((p) => <option key={p.id} value={p.id}>{who(p)}</option>)}</select><span className="mt-1 block font-normal text-slate-500">Gets every new ticket of {edit.name} and can give it to a colleague.</span></label>
            <label className={label}>Usual time until it is done<span className="mt-1 flex items-center gap-2"><input name="days" required inputMode="numeric" defaultValue={d?.days ?? 3} className="w-20 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal tabular-nums" /><span className="font-normal text-slate-500">{s.weekends ? "days" : "working days"}</span></span><span className="mt-1 block font-normal text-slate-500">The app fills in &quot;Needed by&quot; with it. The employee can change the day.</span></label>
          </div>
          <fieldset><legend className={label}>Also work on these tickets <span className="font-normal text-slate-500">(if you like)</span></legend><div className="mt-2 grid max-h-52 gap-2 overflow-y-auto rounded-md border border-slate-200 p-3 text-sm sm:grid-cols-2">{people.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" name="helpers" value={p.id} defaultChecked={d?.helpers.some((h) => h.user.id === p.id)} className="h-4 w-4" />{who(p)}</label>)}</div></fieldset>
          <label className={label}>Problems people can choose, one per line<textarea name="issues" rows={7} defaultValue={(d ? d.issues.map((i) => i.name) : START_ISSUES[edit.name] ?? []).join("\n")} className={field} /><span className="mt-1 block font-normal text-slate-500">&quot;Other&quot; is always there. The report shows which problems come back most.</span></label>
          <div>{tick("isPrivate", "Private tickets", d?.isPrivate ?? edit.name === "Human resources")}<p className="ml-6 mt-1 text-sm text-slate-500">Only the person who asked and the people chosen above can read them. Other colleagues and the company admin cannot. This counts for new tickets, and private tickets always stay private.</p></div>
          <div className="flex items-center gap-3"><SubmitButton className={save}>Save</SubmitButton><Link href="/settings/tickets" className="text-sm font-medium text-slate-700 hover:underline">Cancel</Link></div>
        </form>
      )}

      <section className={`${card} overflow-x-auto`}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>{["Department", "Responsible, gets new tickets", "Also works on them", "Usual time", "Private", ""].map((h, i) => <th key={i} className="whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {departments.map((x) => {
              const desk = x.ticketDesk, lead = desk?.responsible, helpers = desk?.helpers.filter((h) => h.user.isActive).map((h) => h.user.name) ?? [];
              return (
                <tr key={x.id} className="align-top">
                  <td className="py-3 pr-4 font-medium text-slate-900">{x.name}</td>
                  <td className="py-3 pr-4">{lead?.isActive ? lead.name : <><span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${desk ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}`}>{lead ? `${lead.name} left` : "Nobody yet"}</span><span className="mt-0.5 block text-xs text-slate-500">Cannot be chosen in a ticket.{x._count.tickets > 0 && ` ${x._count.tickets} still waiting.`}</span></>}</td>
                  <td className="py-3 pr-4 text-slate-600">{helpers.join(", ") || (desk ? "Nobody else" : "")}</td>
                  <td className="whitespace-nowrap py-3 pr-4">{desk && daysText(desk.days)}</td>
                  <td className="py-3 pr-4">{desk?.isPrivate && "Yes"}</td>
                  <td className="py-3 text-right"><Link href={`/settings/tickets?edit=${x.id}`} className="font-medium text-blue-700 hover:underline">{lead?.isActive ? "Change" : "Choose a person"}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-3 text-sm text-slate-500">A new department is added under <Link href="/settings/users" className="text-blue-700 hover:underline">Users</Link>. A new responsible person gets the new tickets. Open tickets stay with the colleague who has them.</p>
      </section>

      <form key={JSON.stringify(s)} action={saveFollowUp} className={`${card} space-y-4`}>
        <h2 className="font-semibold text-slate-900">Daily follow-up and report</h2>
        {!emailEnabled() && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Email is not set up on this server yet, so nothing is sent.</p>}
        {tick("morningOn", "Send everybody one email in the morning with the tickets that wait for them. No email when nothing waits.", s.morningOn)}
        {tick("mondayReport", "Send the report of last week on Monday morning to the company admin (all departments) and to each responsible person (own departments).", s.mondayReport)}
        <div className="grid gap-5 sm:grid-cols-3">
          <label className={label}>Time of the emails<select name="morningAt" defaultValue={s.morningAt} className={field}>{times.map((t) => <option key={t} value={t}>{clock(t)}</option>)}</select></label>
          <label className={label}>Working days<select name="weekends" defaultValue={s.weekends ? "yes" : "no"} className={field}><option value="no">Monday to Friday</option><option value="yes">Every day</option></select></label>
          <label className={label}>Time zone<select name="timeZone" defaultValue={s.timeZone} className={field}>{[...new Set([...TIME_ZONES, s.timeZone])].sort((a, b) => zoneName(a).localeCompare(zoneName(b))).map((z) => <option key={z} value={z}>{zoneName(z)}</option>)}</select></label>
        </div>
        <label className={label}>Tell the responsible person when a colleague&apos;s ticket is late by<span className="mt-1 flex items-center gap-2"><input name="lateNoticeDays" required inputMode="numeric" defaultValue={s.lateNoticeDays} className="w-20 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal tabular-nums" /><span className="font-normal text-slate-500">days (0 = no email)</span></span></label>
        <SubmitButton className={save}>Save</SubmitButton>
      </form>
    </div>
  );
}
