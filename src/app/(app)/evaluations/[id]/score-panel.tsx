"use client";

import { useState } from "react";
import { ScoreBox } from "@/components/score";
import { useFormAction } from "@/components/use-form-action";
import { SubmitButton } from "@/components/submit-button";
import { TONE_BOX, scoreTone } from "@/lib/evaluation-shared";
import { evaluationAction, saveScores } from "../actions";

export type PanelScore = {
  id: string; name: string; help: string; weight: number; by: string; scorer: string; mine: boolean; visible: boolean; submitted: boolean;
  score: number | null; comment: string; fileName: string; scoredBy: string;
};
type Props = { id: string; scores: PanelScore[]; green: number; amber: number; manage: boolean; people: { id: string; name: string }[]; departments: string[] };

// Criteria with their coloured scores on the left, the chosen one on the right.
export function ScorePanel({ id, scores, green, amber, manage, people, departments }: Props) {
  const { state, onSubmit, pending } = useFormAction(saveScores, {});
  const mine = scores.filter((s) => s.mine);
  const [open, setOpen] = useState((mine.find((s) => s.score == null) ?? mine[0] ?? scores[0])?.id);
  const [values, setValues] = useState<Record<string, number | null>>(() => Object.fromEntries(scores.map((s) => [s.id, s.score])));
  const [removed, setRemoved] = useState<Record<string, boolean>>({});
  const current = scores.find((s) => s.id === open) ?? scores[0];
  const missing = mine.filter((s) => values[s.id] == null).length;
  const pos = mine.findIndex((s) => s.id === current.id);
  const next = pos >= 0 ? mine[pos + 1] : undefined;

  return (
    <div className="grid items-start gap-5 md:grid-cols-[20rem_1fr]">
      <ul className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {scores.map((s) => {
          const v = values[s.id];
          return (
            <li key={s.id}>
              <button type="button" onClick={() => setOpen(s.id)} aria-current={s.id === current.id} className={`flex w-full items-center gap-3 rounded-lg border pl-3 text-left ${s.id === current.id ? "border-blue-400 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}>
                <span className="flex-1 py-2 text-sm text-slate-800">{s.name}<span className="block text-xs text-slate-500">{s.weight}% · {s.mine ? "yours to score" : s.by}</span></span>
                <ScoreBox tone={scoreTone(v, green, amber)}>{v ?? (s.submitted ? "✓" : "–")}</ScoreBox>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="space-y-4">
        <form onSubmit={onSubmit} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          {scores.map((s) => (
            <section key={s.id} hidden={s.id !== current.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{s.name}</h2>
                {s.help && <p className="mt-1 text-sm text-slate-600">{s.help}</p>}
              </div>
              {s.mine ? (
                <>
                  <input type="hidden" name={`score_${s.id}`} value={values[s.id] ?? ""} />
                  <div>
                    <p className="text-sm font-medium text-slate-700">Your score</p>
                    <div role="group" aria-label={`Score for ${s.name}`} className="mt-2 flex flex-wrap gap-2">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                        <button key={n} type="button" aria-pressed={values[s.id] === n} onClick={() => setValues((v) => ({ ...v, [s.id]: n }))}
                          className={`h-11 w-11 rounded-lg border text-sm font-semibold ${values[s.id] === n ? `border-transparent ${TONE_BOX[scoreTone(n, green, amber)]}` : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>{n}</button>
                      ))}
                    </div>
                    <p className="mt-1 flex max-w-[34rem] justify-between text-xs text-slate-500"><span>1 = very poor</span><span>10 = excellent</span></p>
                  </div>
                  <label className="block text-sm font-medium text-slate-700">Comment (optional)
                    <textarea name={`comment_${s.id}`} defaultValue={s.comment} rows={3} maxLength={2000} className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal" />
                    <span className="text-xs font-normal text-slate-500">Only your colleagues see it, never the supplier.</span></label>
                  <div className="text-sm">
                    {s.fileName && !removed[s.id] && <p className="mb-2"><a href={`/evaluations/${id}/files/${s.id}`} className="text-blue-700 hover:underline">{s.fileName}</a> <button type="button" onClick={() => setRemoved((r) => ({ ...r, [s.id]: true }))} className="ml-2 text-xs text-red-600 hover:underline">Remove</button></p>}
                    {removed[s.id] && <input type="hidden" name={`nofile_${s.id}`} value="1" />}
                    <label className="font-medium text-slate-700">Attach a file (optional)<input type="file" name={`file_${s.id}`} className="mt-1 block text-sm font-normal file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" /></label>
                  </div>
                </>
              ) : (
                <div className="space-y-2 text-sm text-slate-700">
                  {s.visible && s.score != null ? (
                    <>
                      <p>Score: <b>{s.score} / 10</b></p>
                      {s.comment && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2">{s.comment}</p>}
                      {s.fileName && <p><a href={`/evaluations/${id}/files/${s.id}`} className="text-blue-700 hover:underline">{s.fileName}</a></p>}
                    </>
                  ) : <p>{s.submitted ? "Submitted. The score is shown when everyone has finished." : `Waiting for ${s.by}.`}</p>}
                  {s.scoredBy && <p className="text-xs text-slate-500">Scored by {s.scoredBy}</p>}
                </div>
              )}
            </section>
          ))}
          {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
          {mine.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {next && <button type="button" onClick={() => setOpen(next.id)} className="rounded-md border border-blue-300 bg-white px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50">Next: {next.name} →</button>}
              <button name="op" value="submit" disabled={pending || missing > 0} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{pending ? "Working…" : "Submit my scores"}</button>
              <button name="op" value="draft" disabled={pending} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">Save draft</button>
              {missing > 0 && <span className="text-sm text-slate-500">{missing} score{missing === 1 ? "" : "s"} still missing</span>}
            </div>
          )}
        </form>
        {manage && !current.submitted && (
          <form key={current.id} action={evaluationAction} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="scoreId" value={current.id} />
            <label className="flex items-center gap-2 text-slate-600">“{current.name}” is scored by
              <select name="scorer" defaultValue={current.scorer} className="rounded-md border border-slate-300 bg-white px-2 py-1.5">
                {departments.length > 0 && <optgroup label="Departments">{departments.map((d) => <option key={d} value={`d:${d}`}>{d}</option>)}</optgroup>}
                <optgroup label="People">{people.map((p) => <option key={p.id} value={`u:${p.id}`}>{p.name}</option>)}</optgroup>
              </select></label>
            <SubmitButton name="op" value="reassign" className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Change</SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
