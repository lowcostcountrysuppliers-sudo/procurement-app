"use client";

import Link from "next/link";
import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { sendExpenses } from "./actions";

export type UnsentRow = {
  id: string; title: string; type: string; date: string; paidWith: string; trip: string | null; amount: string; converted: string | null;
  value: number; own: number; ready: boolean; reading: boolean; receipt: boolean; problems: { level: "stop" | "warn"; text: string }[];
};

// Expenses that are not sent yet. What is ready is ticked already, so sending is one click.
export function UnsentList({ rows, currency, policy }: { rows: UnsentRow[]; currency: string; policy: string }) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const ready = rows.filter((r) => r.ready), chosen = ready.filter((r) => !off.has(r.id));
  const money = (v: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(v);
  const total = chosen.reduce((s, r) => s + r.value, 0), own = chosen.reduce((s, r) => s + r.own, 0);
  const toggle = (id: string) => setOff((x) => { const y = new Set(x); if (!y.delete(id)) y.add(id); return y; });
  return (
    <form action={sendExpenses} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 text-sm">
        <input type="checkbox" aria-label="Choose all that are ready" disabled={!ready.length} checked={ready.length > 0 && chosen.length === ready.length} onChange={(e) => setOff(new Set(e.target.checked ? [] : ready.map((r) => r.id)))} className="h-4 w-4" />
        <h2 className="font-semibold text-slate-900">Not sent yet</h2>
        <span className="text-slate-500">{ready.length} of {rows.length} ready</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start gap-3 px-4 py-3 text-sm hover:bg-slate-50">
            <input type="checkbox" name="ids" value={r.id} aria-label={`Send ${r.title}`} disabled={!r.ready} checked={r.ready && !off.has(r.id)} onChange={() => toggle(r.id)} className="mt-1 h-4 w-4" />
            <Link href={`/expenses/${r.id}`} className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block truncate font-medium text-blue-700">{r.title}{!r.receipt && <span className="ml-2 text-xs font-normal text-slate-500">no receipt</span>}</span>
                <span className="block text-xs text-slate-500">{[r.type, r.date, r.paidWith, r.trip].filter(Boolean).join(" · ")}</span>
                {r.reading ? <span className="mt-1 inline-block animate-pulse rounded-md bg-blue-50 px-2 py-0.5 text-xs text-blue-800">Reading the receipt…</span>
                  : r.problems.map((p) => <span key={p.text} className={`mr-1 mt-1 inline-block rounded-md px-2 py-0.5 text-xs ${p.level === "stop" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{p.level === "stop" ? "Fix: " : ""}{p.text}</span>)}
              </span>
              <span className="text-right tabular-nums"><span className="block font-semibold text-slate-900">{r.amount}</span>{r.converted && <span className="block text-xs text-slate-500">{r.converted}</span>}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-sm">
        <div>
          <p className="font-medium text-slate-900">{chosen.length ? `${money(total)} chosen${own < total ? `, ${money(own)} of it is your own money` : ""}` : ready.length ? "Tick the expenses you want to send." : "Fix the points in red first. Click an expense to open it."}</p>
          <p className="text-slate-500">{policy}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input name="title" maxLength={120} placeholder="Title (optional)" aria-label="Title of the claim" className="w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
          {chosen.length ? <SubmitButton className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">{`Send ${chosen.length} for approval`}</SubmitButton>
            : <button type="button" disabled className="rounded-lg bg-slate-300 px-4 py-2 text-sm font-semibold text-white">Send for approval</button>}
        </div>
      </div>
    </form>
  );
}
