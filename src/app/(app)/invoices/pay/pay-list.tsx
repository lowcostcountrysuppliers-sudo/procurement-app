"use client";

import Link from "next/link";
import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { formatDate } from "@/lib/dates";
import type { BooksState } from "@/lib/books-sync";
import { booksAction, payInvoices } from "../actions";
import { BooksCell } from "../books-cell";

export type PayRow = { id: string; supplier: string; number: string; orders: string; checked: string; due: string; vat: number; amount: number; currency: string; books: BooksState | null };
const money = (v: number, c: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency: c }).format(v);

export function PayList({ rows, today, tax, books }: { rows: PayRow[]; today: string; tax: string; books: { program: string; looked: string | null; broken: boolean } | null }) {
  const [on, setOn] = useState<Set<string>>(new Set()), chosen = rows.filter((r) => on.has(r.id)), all = chosen.length === rows.length;
  const sums = [...Map.groupBy(chosen, (r) => r.currency)].map(([c, list]) => money(list.reduce((a, r) => a + r.amount, 0), c)).join(" + ");
  const toggle = (id: string) => setOn((x) => { const y = new Set(x); if (!y.delete(id)) y.add(id); return y; });
  if (!rows.length) return <p className="rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">There is nothing to pay. Checked invoices appear here.</p>;
  return (
    <div className="space-y-4">
    {books && <form action={booksAction} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600">{books.broken ? <span className="text-red-700">{books.program} no longer accepts the connection. A company admin connects it again under Settings, {books.program}.</span> : <><span className="flex-1">Checked invoices go to {books.program} by themselves. The app looks every hour what is paid there{books.looked && `, last at ${books.looked}`}.</span><SubmitButton className="font-semibold text-blue-700 hover:underline">Look now</SubmitButton></>}</form>}
    <form action={payInvoices} className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-slate-900">To pay</h2>
        <span className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-slate-600">Paid on<DateInput name="paidOn" required max={today} defaultValue={today} className="rounded-lg border border-slate-300 bg-white px-3 py-2" /></label>
          {chosen.length ? <SubmitButton className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800">{`Mark ${chosen.length} as paid · ${sums}`}</SubmitButton> : <button type="button" disabled className="rounded-lg bg-slate-300 px-4 py-2 font-semibold text-white">Mark as paid</button>}</span>
      </div>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-left">
        <thead className="text-xs text-slate-500"><tr><th className="w-8 border-b border-slate-200 pb-2"><input type="checkbox" checked={all} onChange={() => setOn(all ? new Set() : new Set(rows.map((r) => r.id)))} aria-label="Choose all" className="h-4 w-4" /></th>{["Supplier", "Invoice", "Order", "Checked", "Pay by", tax, "To pay", ...(books ? [books.program] : [])].map((h, i) => <th key={h} className={`whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium ${i === 5 || i === 6 ? "text-right" : i > 6 ? "pl-5" : ""}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">{rows.map((r) => (
          <tr key={r.id}>
            <td className="py-3"><input type="checkbox" name="ids" value={r.id} checked={on.has(r.id)} onChange={() => toggle(r.id)} aria-label={`${r.supplier} ${r.number}`} className="h-4 w-4" /></td>
            <td className="py-3 pr-4 font-semibold text-slate-900">{r.supplier}</td><td className="py-3 pr-4"><Link href={`/invoices/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.number}</Link></td><td className="py-3 pr-4">{r.orders}</td><td className="py-3 pr-4 text-slate-600">{r.checked}</td>
            <td className="whitespace-nowrap py-3 pr-4">{r.due ? <span className={r.due < today ? "rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700" : r.due === today ? "rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800" : ""}>{formatDate(new Date(r.due))}{r.due < today && ", late"}</span> : "–"}</td>
            <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{money(r.vat, r.currency)}</td><td className="whitespace-nowrap py-3 text-right font-semibold tabular-nums text-slate-900">{money(r.amount, r.currency)}</td>{books && <td className="py-3 pl-5"><BooksCell id={r.id} x={r.books} /></td>}
          </tr>
        ))}</tbody>
      </table></div>
      <p className="mt-3 text-slate-500">{books ? `You pay in ${books.program} or in your bank as usual. What is paid in ${books.program} moves to Paid by itself. If you pay without ${books.program}, mark it here.` : "You pay in your bank as usual. Then mark the invoices as paid here."} Credit notes are shown with a minus: they lower what you pay.</p>
    </form>
    </div>
  );
}
