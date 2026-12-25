"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { useFormAction } from "@/components/use-form-action";
import { startEvaluations } from "../actions";

type Supplier = { id: string; name: string; number: string; orders: number; amount: string; started: boolean };
type Props = {
  kind: "year" | "quarter"; period: string; periods: string[]; onlySupplier: string; minDate: string; deadline: string;
  criteria: { id: string; name: string; weight: number; scorer: string; emptyDepartment: string }[];
  people: { id: string; name: string }[]; departments: { name: string; members: number }[]; suppliers: Supplier[];
};
const ic = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const card = "rounded-xl border border-slate-200 bg-white p-5";

export function StartForm(p: Props) {
  const router = useRouter();
  const { state, onSubmit, pending } = useFormAction(startEvaluations, {});
  const [deadline, setDeadline] = useState(p.deadline);
  const [scorers, setScorers] = useState<Record<string, string>>(() => Object.fromEntries(p.criteria.map((c) => [c.id, c.scorer])));
  // Suppliers with orders in the period are ticked; the buyer can change the list.
  const [ticked, setTicked] = useState(() => new Set(p.suppliers.filter((s) => !s.started && (p.onlySupplier ? s.id === p.onlySupplier : s.orders > 0)).map((s) => s.id)));
  const [q, setQ] = useState("");
  const load = (kind: string, period = "") => router.replace(`/evaluations/new?${new URLSearchParams({ kind, ...(period && { period }), ...(p.onlySupplier && { supplier: p.onlySupplier }) })}`);
  const toggle = (id: string) => setTicked((t) => { const n = new Set(t); if (!n.delete(id)) n.add(id); return n; });
  const match = (s: Supplier) => `${s.name} ${s.number}`.toLowerCase().includes(q.toLowerCase());
  const shown = p.suppliers.filter(match);
  const groups = [{ title: `Orders in ${p.period}`, list: shown.filter((s) => s.orders > 0) }, { title: `No orders in ${p.period}`, list: shown.filter((s) => !s.orders) }];

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {[...ticked].map((id) => <input key={id} type="hidden" name="supplier" value={id} />)}
      <section className={`${card} grid gap-4 sm:grid-cols-3`}>
        <h2 className="font-semibold text-slate-900 sm:col-span-3">1. Period and deadline</h2>
        <label className="text-sm font-medium text-slate-700">How often<select value={p.kind} onChange={(e) => load(e.target.value)} className={ic}><option value="year">Yearly</option><option value="quarter">Quarterly</option></select></label>
        <label className="text-sm font-medium text-slate-700">Period<select name="period" value={p.period} onChange={(e) => load(p.kind, e.target.value)} className={ic}>{p.periods.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="text-sm font-medium text-slate-700">Deadline for scores<DateInput name="deadline" required min={p.minDate} value={deadline} onValue={setDeadline} className={ic} /></label>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-900">2. Suppliers <span className="text-sm font-normal text-slate-500">({ticked.size} chosen)</span></h2>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a supplier…" aria-label="Find a supplier" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
        </div>
        <p className="mt-1 text-sm text-slate-600">Suppliers you ordered from in this period are ticked for you. Check the list before you start.</p>
        <div className="mt-3 max-h-96 space-y-4 overflow-y-auto">
          {groups.map((g) => g.list.length > 0 && (
            <div key={g.title}>
              <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>{g.title}</span>
                <span className="space-x-3">
                  <button type="button" className="text-blue-700 hover:underline" onClick={() => setTicked((t) => new Set([...t, ...g.list.filter((s) => !s.started).map((s) => s.id)]))}>Tick all</button>
                  <button type="button" className="text-blue-700 hover:underline" onClick={() => setTicked((t) => new Set([...t].filter((id) => !g.list.some((s) => s.id === id))))}>Untick all</button>
                </span></div>
              <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {g.list.map((s) => (
                  <li key={s.id}>
                    <label className={`flex items-center gap-3 px-3 py-2 text-sm ${s.started ? "text-slate-400" : "cursor-pointer hover:bg-slate-50"}`}>
                      <input type="checkbox" checked={ticked.has(s.id)} disabled={s.started} onChange={() => toggle(s.id)} />
                      <span className="flex-1">{s.name} <span className="text-xs text-slate-400">{s.number}</span></span>
                      <span className="text-right text-xs text-slate-500">{s.started ? "Already started" : s.orders ? `${s.orders} order${s.orders === 1 ? "" : "s"} · ${s.amount}` : ""}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!shown.length && <p className="text-sm text-slate-500">No suppliers found.</p>}
        </div>
      </section>

      <section className={card}>
        <h2 className="font-semibold text-slate-900">3. Who scores what</h2>
        <p className="mt-1 text-sm text-slate-600">In a department, anyone can give the score. Your admin sets these defaults in Settings.</p>
        <ul className="mt-3 divide-y divide-slate-100">
          {p.criteria.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="min-w-48 flex-1"><b className="font-medium text-slate-900">{c.name}</b> <span className="text-slate-500">{c.weight}%</span>
                {c.emptyDepartment && <span className="block text-xs text-amber-700">Nobody is in the {c.emptyDepartment} department yet, so it goes to you. You can choose someone else.</span>}</span>
              <select name={`scorer_${c.id}`} value={scorers[c.id]} onChange={(e) => setScorers((s) => ({ ...s, [c.id]: e.target.value }))} aria-label={`Who scores ${c.name}`} className="w-64 rounded-md border border-slate-300 bg-white px-3 py-2">
                {p.departments.length > 0 && <optgroup label="Departments">{p.departments.map((d) => <option key={d.name} value={`d:${d.name}`}>{d.name} ({d.members})</option>)}</optgroup>}
                <optgroup label="People">{p.people.map((x) => <option key={x.id} value={`u:${x.id}`}>{x.name}</option>)}</optgroup>
              </select>
            </li>
          ))}
        </ul>
      </section>
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button disabled={pending || !ticked.size} className="rounded-md bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{pending ? "Starting…" : `Start ${ticked.size} evaluation${ticked.size === 1 ? "" : "s"}`}</button>
    </form>
  );
}
