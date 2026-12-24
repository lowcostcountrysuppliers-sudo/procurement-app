"use client";

import { useState } from "react";
import { useFormAction } from "@/components/use-form-action";
import { saveEvaluationSettings } from "./actions";

type Row = { name: string; help: string; weight: string; scorer: string };
type Props = { rows: Row[]; people: { id: string; name: string }[]; departments: { name: string; members: number }[]; limits: { green: string; amber: string; evalReminderDays: string; auditReminderDays: string } };
const cell = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
const card = "rounded-xl border border-slate-200 bg-white p-5";

export function CriteriaForm(p: Props) {
  const { state, onSubmit, pending } = useFormAction(saveEvaluationSettings, {});
  const [rows, setRows] = useState(p.rows);
  const set = (i: number, k: keyof Row, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const sum = rows.reduce((s, r) => s + (Number(r.weight) || 0), 0);
  const empty = [...new Set(rows.flatMap((r) => (r.scorer.startsWith("d:") && !p.departments.find((d) => `d:${d.name}` === r.scorer)?.members ? [r.scorer.slice(2)] : [])))];
  const number = (name: keyof Props["limits"], label: string, step = "1") => (
    <label className="text-sm font-medium text-slate-700">{label}<input type="number" name={name} step={step} min={0} required defaultValue={p.limits[name]} className={`${cell} mt-1 block w-28`} /></label>
  );
  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <input type="hidden" name="rows" value={JSON.stringify(rows)} />
      <section className={card}>
        <h2 className="font-semibold text-slate-900">Criteria</h2>
        <ul className="mt-3 space-y-3">
          {rows.map((r, i) => (
            <li key={i} className="grid items-start gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_6rem_15rem_auto]">
              <input value={r.name} onChange={(e) => set(i, "name", e.target.value)} placeholder="Criterion" aria-label="Criterion" className={cell} />
              <label className="flex items-center gap-1 text-sm text-slate-500"><input type="number" min={1} max={100} value={r.weight} onChange={(e) => set(i, "weight", e.target.value)} aria-label={`Weight of ${r.name}`} className={`${cell} w-16 text-right`} />%</label>
              <select value={r.scorer} onChange={(e) => set(i, "scorer", e.target.value)} aria-label={`Who scores ${r.name}`} className={cell}>
                <option value="">The person who starts it</option>
                <optgroup label="Departments">{p.departments.map((d) => <option key={d.name} value={`d:${d.name}`}>{d.name} ({d.members})</option>)}</optgroup>
                <optgroup label="People">{p.people.map((x) => <option key={x.id} value={`u:${x.id}`}>{x.name}</option>)}</optgroup>
              </select>
              <button type="button" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} className="px-2 py-1.5 text-sm text-red-600 hover:underline">Remove</button>
              <input value={r.help} onChange={(e) => set(i, "help", e.target.value)} placeholder="Help text for the evaluators (optional)" aria-label={`Help text for ${r.name}`} className={`${cell} text-slate-600 sm:col-span-4`} />
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between text-sm">
          <button type="button" onClick={() => setRows((x) => [...x, { name: "", help: "", weight: String(Math.max(1, 100 - sum)), scorer: "" }])} className="font-medium text-blue-700 hover:underline">+ Add criterion</button>
          <span className={sum === 100 ? "text-green-700" : "font-medium text-red-700"}>Total {sum}%{sum !== 100 && " (must be 100%)"}</span>
        </div>
        {empty.length > 0 && <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Nobody is in {empty.join(" or ")} yet. Until you give someone that department in Settings → Users, the person who starts the evaluation scores it.</p>}
      </section>
      <section className={`${card} flex flex-wrap gap-6`}>
        <h2 className="w-full font-semibold text-slate-900">Colours and reminders</h2>
        {number("green", "Green from", "0.1")}{number("amber", "Amber from", "0.1")}
        {number("evalReminderDays", "Remind before a deadline (days)")}{number("auditReminderDays", "Remind before an audit (days)")}
        <p className="w-full text-xs text-slate-500">Scores below the amber limit are red. 0 days switches a reminder off. The deadline reminder covers scores, questionnaires and improvement actions.</p>
      </section>
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button disabled={pending} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{pending ? "Saving…" : "Save"}</button>
    </form>
  );
}
