"use client";

import Link from "next/link";
import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { openTicket } from "../actions";
import { FILES, SendForm } from "../send-form";

const field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal", label = "block text-sm font-medium text-slate-700", soft = "font-normal text-slate-500";
export type Desk = { id: string; name: string; person: string; isPrivate: boolean; days: string; needed: string; issues: { id: string; name: string }[] };

export function TicketForm({ desks, today }: { desks: Desk[]; today: string }) {
  const [id, setId] = useState(""), [issue, setIssue] = useState(""), [needed, setNeeded] = useState(""), [own, setOwn] = useState(false);
  const desk = desks.find((d) => d.id === id);
  return (
    <SendForm action={openTicket} className="max-w-2xl space-y-5 rounded-2xl border border-slate-200 bg-white p-5" buttons={(busy) => (
      <div className="flex gap-3">
        <button disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">{busy ? "Sending…" : "Send ticket"}</button>
        <Link href="/tickets" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</Link>
      </div>
    )}>
      <label className={label}>Which department can help?
        <select name="departmentId" required value={id} onChange={(e) => { const d = desks.find((x) => x.id === e.target.value); setId(e.target.value); setIssue(""); if (!own) setNeeded(d?.needed ?? ""); }} className={field}><option value="">Choose…</option>{desks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        {desk && <span className={`mt-1 block text-sm ${soft}`}>Goes to {desk.person}.{desk.isPrivate && " Only you and the people who work on it can read it."}</span>}
      </label>
      {desk && <label className={label}>What kind of problem is it?
        <select name="issueId" required value={issue} onChange={(e) => setIssue(e.target.value)} className={field}><option value="">Choose…</option>{desk.issues.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}<option value="other">Other</option></select>
      </label>}
      <label className={label}>What is it about?<input name="title" required maxLength={120} placeholder="In a few words" className={field} /></label>
      <label className={label}>Tell a little more <span className={soft}>(if you like)</span><textarea name="description" rows={4} maxLength={5000} className={field} /></label>
      <label className={label}>Photos or PDF files <span className={soft}>(if you like)</span><input type="file" name="files" accept={FILES} multiple className="mt-1 block w-full text-sm font-normal text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium" /></label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className={label}>Needed by<DateInput name="neededBy" required min={today} value={needed} onValue={(v) => { setNeeded(v); setOwn(!!v); }} className={field} />{desk && !own && <span className={`mt-1 block text-sm ${soft}`}>{desk.name} usually needs {desk.days}. You can change it.</span>}</label>
        <label className={label}>PO number <span className={soft}>(if it is about an order)</span><input name="po" maxLength={40} placeholder="PO-000118" className={field} /></label>
      </div>
      <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" name="urgent" className="mt-0.5 h-4 w-4" /><span><b className="font-semibold">Urgent.</b> Work has stopped because of this.</span></label>
    </SendForm>
  );
}
