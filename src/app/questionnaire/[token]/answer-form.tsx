"use client";

import { useState } from "react";
import { useFormAction } from "@/components/use-form-action";
import { submitAnswers } from "../actions";

const CHOICES = [["yes", "Yes"], ["no", "No"], ["na", "Not applicable"]] as const;

// One card per section. A bar at the bottom shows how many questions are left.
export function AnswerForm({ token, name, company, questions }: { token: string; name: string; company: string; questions: { section: string; text: string }[] }) {
  const { state, onSubmit, pending } = useFormAction(submitAnswers, {});
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const sections = [...new Set(questions.map((q) => q.section))];
  const done = Object.keys(answers).length, left = questions.length - done;
  return (
    <form onSubmit={onSubmit} className="mx-auto mt-5 max-w-3xl space-y-5">
      <input type="hidden" name="token" value={token} />
      {sections.map((s) => (
        <section key={s} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">{s}</h2>
          {questions.map((q, i) => q.section === s && (
            <fieldset key={i} className="mt-4 border-t border-slate-100 pt-4">
              <legend className="float-left w-full text-sm text-slate-800">{q.text}</legend>
              <div className="clear-both flex flex-wrap gap-2 pt-2">
                {CHOICES.map(([v, label]) => (
                  <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm ${answers[i] === v ? "border-indigo-500 bg-indigo-50 font-medium text-indigo-900" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
                    <input type="radio" name={`a_${i}`} value={v} checked={answers[i] === v} onChange={() => setAnswers((a) => ({ ...a, [i]: v }))} className="accent-indigo-600" />{label}
                  </label>
                ))}
              </div>
              <input name={`c_${i}`} maxLength={1000} placeholder="Comment (optional)" aria-label={`Comment on: ${q.text}`} className="mt-2 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </fieldset>
          ))}
        </section>
      ))}
      <div className="sticky bottom-3 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-lg">
        <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-2 rounded-full bg-indigo-600" style={{ width: `${questions.length ? (done / questions.length) * 100 : 0}%` }} /></div>
        {state.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <input name="name" required defaultValue={name} placeholder="Your name" aria-label="Your name" className="min-w-40 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <span className="text-sm text-slate-600">{left ? `${left} question${left === 1 ? "" : "s"} left` : "All answered"}</span>
          <button disabled={pending || left > 0} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">{pending ? "Sending…" : `Send to ${company}`}</button>
        </div>
      </div>
    </form>
  );
}
