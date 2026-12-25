"use client";

import Link from "next/link";
import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { fullDate } from "@/lib/expense-rules";
import { payAction } from "../actions";

export type PayRow = { kind: "ids" | "trips"; id: string; number: string; title: string; person: string; employeeNumber: string | null; due: string; amount: number; exported: boolean };

export function PayList({ rows, currency, today }: { rows: PayRow[]; currency: string; today: string }) {
  const [on, setOn] = useState<Set<string>>(new Set());
  const money = (v: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(v);
  const chosen = rows.filter((r) => on.has(r.id)), dates = [...new Set(rows.map((r) => r.due))].sort();
  const toggle = (ids: string[], value: boolean) => setOn((x) => { const y = new Set(x); for (const id of ids) if (value) y.add(id); else y.delete(id); return y; });
  if (!rows.length) return <p className="rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">There is nothing to pay. Approved claims appear here.</p>;
  return (
    <form action={payAction} className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-sm">
      {dates.map((d) => {
        const list = rows.filter((r) => r.due === d), all = list.every((r) => on.has(r.id));
        return (
          <fieldset key={d}>
            <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <input type="checkbox" checked={all} onChange={() => toggle(list.map((r) => r.id), !all)} aria-label={`Choose all of ${fullDate(new Date(d))}`} className="h-4 w-4" />
              <span className="font-semibold text-slate-900">{fullDate(new Date(d))}</span>
              {d < today && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Late</span>}
              <span className="ml-auto tabular-nums text-slate-600">{money(list.reduce((s, r) => s + r.amount, 0))}</span>
            </div>
            <ul className="divide-y divide-slate-100 border-b border-slate-200">
              {list.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                  <input type="checkbox" name={r.kind} value={r.id} checked={on.has(r.id)} onChange={() => toggle([r.id], !on.has(r.id))} aria-label={`${r.number} ${r.person}`} className="h-4 w-4" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium text-slate-900">{r.person}{r.employeeNumber && <span className="font-normal text-slate-500"> · no. {r.employeeNumber}</span>}</span><span className="block truncate text-xs text-slate-500"><Link href={r.kind === "ids" ? `/expenses/claims/${r.id}` : `/expenses/trips/${r.id}`} className="text-blue-700 hover:underline">{r.number}</Link> · {r.title}</span></span>
                  <span className="font-semibold tabular-nums text-slate-900">{money(r.amount)}</span>
                </li>
              ))}
            </ul>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 py-3">
        <p className="font-medium text-slate-900">{chosen.length ? `${chosen.length} chosen, ${money(chosen.reduce((s, r) => s + r.amount, 0))}` : "Tick what you paid in your bank."}</p>
        <span className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-slate-600">Paid on<DateInput name="paidOn" required defaultValue={today} className="rounded-lg border border-slate-300 bg-white px-3 py-2" /></label>
          {chosen.length ? <SubmitButton className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800">Mark as paid</SubmitButton> : <button type="button" disabled className="rounded-lg bg-slate-300 px-4 py-2 font-semibold text-white">Mark as paid</button>}
        </span>
      </div>
    </form>
  );
}
