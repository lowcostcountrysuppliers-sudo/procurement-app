import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/email";
import { formatDate } from "@/lib/po";
import { canManageEvaluations } from "@/lib/evaluations";
import { TONE_TEXT, answerPoints, asAnswers, asQuestions, percentTone, questionnaireScore } from "@/lib/evaluation-shared";
import { ScoreBox, ScoreRing } from "@/components/score";
import { SubmitButton } from "@/components/submit-button";
import { questionnaireAction } from "../../actions";
import { Notice, secondary } from "../../ui";

export default async function QuestionnaireResultPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser();
  if (!canManageEvaluations(user)) redirect("/evaluations");
  const { id } = await params;
  const sp = await searchParams;
  const r = await db.questionnaireRequest.findFirst({ where: { id, tenantId: user.tenantId }, include: { supplier: true } });
  if (!r) notFound();
  const questions = asQuestions(r.questions), answers = asAnswers(r.answers);
  const { sections } = questionnaireScore(questions, answers);
  const op = (o: string, label: string, cls = secondary) => <form action={questionnaireAction}><input type="hidden" name="id" value={id} /><SubmitButton name="op" value={o} className={cls}>{label}</SubmitButton></form>;
  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/evaluations/questionnaires" className="text-sm text-blue-700 hover:underline">← Questionnaires</Link>
      <Notice msg={sp.msg} error={sp.error} />
      <section className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="space-y-2 text-sm text-slate-600">
          <h1 className="text-2xl font-semibold text-slate-900">{r.name}</h1>
          <p>Supplier: <Link href={`/suppliers/${r.supplierId}`} className="font-semibold text-slate-900 hover:underline">{r.supplier.name}</Link></p>
          <p>Respondent: <b className="text-slate-900">{r.submittedBy ? `${r.submittedBy}, ` : ""}{r.recipientEmail}</b></p>
          <p>{r.submittedAt ? <>Submitted: <b className="text-slate-900">{formatDate(r.submittedAt)}</b></> : <>Deadline: <b className="text-slate-900">{formatDate(r.deadline)}</b> · waiting for the supplier</>}</p>
          <div className="flex flex-wrap items-start gap-2 pt-2">
            {!r.submittedAt && op("remind", "Send reminder now")}
            <details><summary className="cursor-pointer px-2 py-2 text-red-600">Delete</summary><div className="mt-1 space-y-2"><p>{r.submittedAt ? "This removes the answers for good." : "The supplier's link stops working."}</p>{op("delete", "Yes, delete", "rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700")}</div></details>
          </div>
        </div>
        {r.submittedAt && <ScoreRing value={r.score == null ? null : r.score / 100} label={r.score == null ? "n/a" : `${r.score}%`} tone={percentTone(r.score)} />}
      </section>
      {!r.submittedAt && <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">Link for the supplier: <code className="select-all break-all rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-900">{`${APP_URL}/questionnaire/${r.token}`}</code></p>}
      <div className="grid items-start gap-5 md:grid-cols-[20rem_1fr]">
        <ul className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:sticky md:top-4">
          {sections.map((s, i) => <li key={s.name}><a href={`#section-${i}`} className="flex items-center gap-3 rounded-lg border border-slate-200 pl-3 text-sm text-slate-800 hover:bg-slate-50"><span className="flex-1 py-2">{s.name}</span><ScoreBox tone={r.submittedAt ? percentTone(s.percent) : "none"}>{!r.submittedAt ? "–" : s.percent == null ? "n/a" : `${s.percent}%`}</ScoreBox></a></li>)}
        </ul>
        <div className="space-y-4">
          {sections.map((s, i) => (
            <section key={s.name} id={`section-${i}`} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-900">{s.name}</h2>
              <ul className="mt-2 divide-y divide-slate-100">
                {questions.map((q, n) => q.section === s.name && (
                  <li key={n} className="flex items-start gap-4 py-3 text-sm">
                    <div className="flex-1"><p className="text-slate-800">{q.text}</p>{answers[n]?.comment && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-slate-600">{answers[n].comment}</p>}</div>
                    {answers[n] && <span className={`w-28 text-right font-semibold ${TONE_TEXT[percentTone(answerPoints(q, answers[n]))]}`}>{{ yes: "Yes", no: "No", na: "Not applicable" }[answers[n].a]}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
