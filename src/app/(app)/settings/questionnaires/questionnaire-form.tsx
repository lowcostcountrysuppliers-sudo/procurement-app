"use client";

import { useState } from "react";
import { useFormAction } from "@/components/use-form-action";
import type { Question } from "@/lib/evaluation-shared";
import { saveQuestionnaire } from "../evaluation/actions";

type Section = { name: string; questions: { text: string; good: "yes" | "no" }[] };
const cell = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";

function toSections(questions: Question[]): Section[] {
  const out: Section[] = [];
  for (const q of questions) {
    let s = out.find((x) => x.name === q.section);
    if (!s) out.push((s = { name: q.section, questions: [] }));
    s.questions.push({ text: q.text, good: q.good });
  }
  return out.length ? out : [{ name: "", questions: [{ text: "", good: "yes" }] }];
}

export function QuestionnaireForm({ id, name, intro, questions }: { id: string; name: string; intro: string; questions: Question[] }) {
  const { state, onSubmit, pending } = useFormAction(saveQuestionnaire, {});
  const [sections, setSections] = useState(() => toSections(questions));
  const setSection = (i: number, s: Section) => setSections((x) => x.map((y, j) => (j === i ? s : y)));
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="rows" value={JSON.stringify(sections.flatMap((s) => s.questions.map((q) => ({ ...q, section: s.name }))))} />
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <label className="block text-sm font-medium text-slate-700">Name<input name="name" required defaultValue={name} maxLength={100} placeholder="e.g. Sustainable practices" className={`${cell} mt-1 block w-full`} /></label>
        <label className="block text-sm font-medium text-slate-700">Introduction for the supplier (optional)<textarea name="intro" defaultValue={intro} rows={2} maxLength={1000} className={`${cell} mt-1 block w-full font-normal`} /></label>
      </div>
      {sections.map((s, i) => (
        <section key={i} className="space-y-2 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex gap-2">
            <input value={s.name} onChange={(e) => setSection(i, { ...s, name: e.target.value })} placeholder="Section, e.g. Quality management" aria-label="Section name" maxLength={80} className={`${cell} flex-1 font-semibold`} />
            <button type="button" onClick={() => setSections((x) => x.filter((_, j) => j !== i))} className="px-2 text-sm text-red-600 hover:underline">Remove section</button>
          </div>
          {s.questions.map((q, n) => {
            const setQ = (v: Partial<typeof q>) => setSection(i, { ...s, questions: s.questions.map((y, j) => (j === n ? { ...y, ...v } : y)) });
            return (
              <div key={n} className="flex flex-wrap items-center gap-2 pl-4">
                <input value={q.text} onChange={(e) => setQ({ text: e.target.value })} placeholder="Yes/No question" aria-label="Question" maxLength={500} className={`${cell} min-w-64 flex-1`} />
                <label className="flex items-center gap-1 text-xs text-slate-600">Good answer<select value={q.good} onChange={(e) => setQ({ good: e.target.value as "yes" | "no" })} className={cell}><option value="yes">Yes</option><option value="no">No</option></select></label>
                <button type="button" onClick={() => setSection(i, { ...s, questions: s.questions.filter((_, j) => j !== n) })} aria-label="Remove question" className="px-1 text-sm text-red-600 hover:underline">✕</button>
              </div>
            );
          })}
          <button type="button" onClick={() => setSection(i, { ...s, questions: [...s.questions, { text: "", good: "yes" }] })} className="pl-4 text-sm font-medium text-blue-700 hover:underline">+ Add question</button>
        </section>
      ))}
      <button type="button" onClick={() => setSections((x) => [...x, { name: "", questions: [{ text: "", good: "yes" }] }])} className="text-sm font-medium text-blue-700 hover:underline">+ Add section</button>
      <p className="text-sm text-slate-600">The good answer counts 100%, the other answer 0%. “Not applicable” is left out. Each section shows its average, and the result is the average of all sections.</p>
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button disabled={pending} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{pending ? "Saving…" : "Save questionnaire"}</button>
    </form>
  );
}
