"use client";

import Link from "next/link";
import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { fullDate } from "@/lib/expense-rules";
import type { BooksState } from "@/lib/books-sync";
import { BooksCell } from "../../invoices/books-cell";
import { claimBooksAction, payAction } from "../actions";

export type PayRow = { kind: "ids" | "trips"; id: string; number: string; title: string; person: string; employeeNumber: string | null; due: string; amount: number; exported: boolean; books: BooksState | null };
type Stuck = { id: string; number: string; title: string; person: string; books: BooksState | null };
type Books = { program: string; sending: boolean; readPaid: boolean; looked: string | null; broken: boolean };

export function PayList({ rows, currency, today, books, stuck }: { rows: PayRow[]; currency: string; today: string; books: Books | null; stuck: Stuck[] }) {
  const [on, setOn] = useState<Set<string>>(new Set());
  const money = (v: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(v);
  const chosen = rows.filter((r) => on.has(r.id)), dates = [...new Set(rows.map((r) => r.due))].sort();
  const toggle = (ids: string[], value: boolean) => setOn((x) => { const y = new Set(x); for (const id of ids) if (value) y.add(id); else y.delete(id); return y; });
  const top = (
    <>
      {books && (
        <form action={claimBooksAction} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600">
          {books.broken ? <span className="text-red-700">{books.program} no longer accepts the connection. A company admin connects it again under Settings, {books.program}.</span>
            : <><span className="flex-1">{books.sending ? `Approved claims go to ${books.program} by themselves.` : `New claims are not sent to ${books.program}.`}{books.readPaid && ` The app looks every hour what is paid there${books.looked ? `, last at ${books.looked}` : ""}.`}</span><SubmitButton className="font-semibold text-blue-700 hover:underline">Look now</SubmitButton></>}
        </form>
      )}
      {stuck.length > 0 && (
        <form className="rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm">
          <h2 className="font-semibold text-slate-900">Nothing to pay, but not in {books?.program ?? "your accounts"}</h2>
          <ul className="mt-2 divide-y divide-slate-100">{stuck.map((c) => <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5"><span><span className="font-medium text-slate-900">{c.person}</span><span className="block text-xs text-slate-500"><Link href={`/expenses/claims/${c.id}`} className="text-blue-700 hover:underline">{c.number}</Link> · {c.title}</span></span><span className="text-xs"><BooksCell id={c.id} x={c.books} action={claimBooksAction} /></span></li>)}</ul>
        </form>
      )}
    </>
  );
  if (!rows.length) return <div className="space-y-5">{top}<p className="rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">There is nothing to pay. Approved claims appear here.</p></div>;
  return (
    <div className="space-y-5">{top}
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
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <input type="checkbox" name={r.kind} value={r.id} checked={on.has(r.id)} onChange={() => toggle([r.id], !on.has(r.id))} aria-label={`${r.number} ${r.person}`} className="h-4 w-4" />
                  <span className="min-w-0 flex-1 basis-56"><span className="block truncate font-medium text-slate-900">{r.person}{r.employeeNumber && <span className="font-normal text-slate-500"> · no. {r.employeeNumber}</span>}</span><span className="block truncate text-xs text-slate-500"><Link href={r.kind === "ids" ? `/expenses/claims/${r.id}` : `/expenses/trips/${r.id}`} className="text-blue-700 hover:underline">{r.number}</Link> · {r.title}</span></span>
                  {r.books && <span className="text-xs sm:w-72"><BooksCell id={r.id} x={r.books} action={claimBooksAction} /></span>}
                  <span className="ml-auto w-28 text-right font-semibold tabular-nums text-slate-900">{money(r.amount)}</span>
                </li>
              ))}
            </ul>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 py-3">
        <p className={`max-w-sm ${books && !chosen.length ? "text-slate-600" : "font-medium text-slate-900"}`}>{!chosen.length && books?.readPaid ? `Pay in ${books.program}: the claim becomes Paid here by itself. Pay without ${books.program}: tick it and mark it here.` : chosen.length ? `${chosen.length} chosen, ${money(chosen.reduce((s, r) => s + r.amount, 0))}` : "Tick what you paid in your bank."}</p>
        <span className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-slate-600">Paid on<DateInput name="paidOn" required defaultValue={today} className="rounded-lg border border-slate-300 bg-white px-3 py-2" /></label>
          {chosen.length ? <SubmitButton className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800">Mark as paid</SubmitButton> : <button type="button" disabled className="rounded-lg bg-slate-300 px-4 py-2 font-semibold text-white">Mark as paid</button>}
        </span>
      </div>
    </form>
    </div>
  );
}
