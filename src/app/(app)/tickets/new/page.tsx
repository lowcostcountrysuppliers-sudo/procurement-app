import Link from "next/link";
import { redirect } from "next/navigation";
import { isoDate } from "@/lib/dates";
import { workingDays } from "@/lib/ticket-rules";
import { openDesks, requireTickets, todayAt } from "@/lib/tickets";
import { TicketForm } from "./ticket-form";

export default async function NewTicketPage() {
  const { access, settings } = await requireTickets(), today = todayAt(settings);
  if (!access.create) redirect("/tickets");
  const desks = await openDesks(access.companyId);
  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/tickets" className="text-sm text-blue-700 hover:underline">← Tickets</Link>
      <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">New ticket</h1><p className="text-sm text-slate-600">Say what you need. The right person gets it straight away.</p></div>
      {desks.length ? <TicketForm today={isoDate(today)} desks={desks.map((d) => ({ id: d.departmentId, name: d.department.name, person: d.responsible!.name, isPrivate: d.isPrivate, issues: d.issues, days: d.days ? `${d.days}${settings.weekends ? "" : " working"} day${d.days === 1 ? "" : "s"}` : "less than a day", needed: isoDate(workingDays(today, d.days, settings.weekends)) }))} />
        : <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800">Your company has not chosen yet who gets the tickets. {access.admin ? <Link href="/settings/tickets" className="font-semibold text-blue-700 hover:underline">Choose the people in Settings</Link> : "Please ask your company admin."}</p>}
    </div>
  );
}
