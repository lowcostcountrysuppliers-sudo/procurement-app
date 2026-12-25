import Link from "next/link";
import { DateInput } from "@/components/date-input";
import type { CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { isoDate } from "@/lib/po";
import { AUDIT_LABEL, AUDIT_STYLE, TONE_BOX, TONE_TEXT, auditState, percentTone, scoreTone } from "@/lib/evaluation-shared";
import { SubmitButton } from "@/components/submit-button";
import { saveAudit } from "../../evaluations/actions";

type Supplier = { id: string; lastAuditDate: Date | null; plannedAuditDate: Date | null; auditExempt: boolean };

// Audit dates, latest score and history on the supplier's own page.
export async function SupplierEvaluations({ user, supplier: s }: { user: CurrentUser; supplier: Supplier }) {
  const [evaluations, questionnaires, openActions] = await Promise.all([
    db.supplierEvaluation.findMany({ where: { supplierId: s.id }, orderBy: [{ periodTo: "desc" }, { createdAt: "desc" }], take: 12 }),
    db.questionnaireRequest.findMany({ where: { supplierId: s.id }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, name: true, score: true, submittedAt: true, deadline: true } }),
    db.improvementAction.count({ where: { supplierId: s.id, doneAt: null } }),
  ]);
  const latest = evaluations.find((e) => e.status === "SUBMITTED");
  const tone = (e: (typeof evaluations)[number]) => scoreTone(e.total == null ? null : Number(e.total), Number(e.greenFrom), Number(e.amberFrom));
  const state = auditState(s, today(), user.tenant.auditReminderDays);
  const field = "mt-1 block rounded-md border border-slate-300 px-3 py-2 text-sm font-normal";
  return (
    <section className="grid gap-6 rounded-xl border border-slate-200 bg-white p-5 text-sm md:grid-cols-2">
      <div className="space-y-3">
        <div className="flex items-center gap-2"><h2 className="font-semibold text-slate-900">Supplier audit</h2><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${AUDIT_STYLE[state]}`}>{AUDIT_LABEL[state]}</span></div>
        <form key={`${isoDate(s.lastAuditDate)}-${isoDate(s.plannedAuditDate)}`} action={saveAudit} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="id" value={s.id} /><input type="hidden" name="from" value="supplier" />
          <label className="font-medium text-slate-700">Last audit<DateInput name="last" max={isoDate(today())} defaultValue={isoDate(s.lastAuditDate)} className={field} /></label>
          <label className="font-medium text-slate-700">Planned audit<DateInput name="planned" defaultValue={isoDate(s.plannedAuditDate)} className={field} /></label>
          <SubmitButton name="op" value="save" className="rounded-md bg-blue-700 px-3 py-2 font-medium text-white hover:bg-blue-800">Save</SubmitButton>
          {s.plannedAuditDate && <SubmitButton name="op" value="remove" className="py-2 text-red-600 hover:underline">Remove</SubmitButton>}
        </form>
        <p className="text-xs text-slate-500">Enter a new last audit and the next one is planned a year later.</p>
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-3"><h2 className="font-semibold text-slate-900">Evaluations</h2>{latest && <span className={`rounded-md px-2 py-0.5 font-semibold ${TONE_BOX[tone(latest)]}`}>{Number(latest.total)} / 10</span>}</div>
        <ul className="divide-y divide-slate-100">
          {evaluations.map((e) => <li key={e.id} className="flex justify-between py-1.5"><Link href={`/evaluations/${e.id}`} className="text-blue-700 hover:underline">{e.period}</Link><span className={`font-semibold ${TONE_TEXT[tone(e)]}`}>{e.total == null ? "Pending" : `${Number(e.total)} / 10`}</span></li>)}
          {questionnaires.map((q) => <li key={q.id} className="flex justify-between py-1.5"><Link href={`/evaluations/questionnaires/${q.id}`} className="text-blue-700 hover:underline">Questionnaire: {q.name}</Link><span className={`font-semibold ${TONE_TEXT[percentTone(q.score)]}`}>{q.submittedAt ? (q.score == null ? "Answered" : `${q.score}%`) : "Waiting"}</span></li>)}
          {!evaluations.length && !questionnaires.length && <li className="py-1.5 text-slate-500">Not evaluated yet.</li>}
        </ul>
        {openActions > 0 && <p><Link href="/evaluations/actions" className="font-medium text-amber-700 hover:underline">{openActions} open improvement action{openActions === 1 ? "" : "s"}</Link></p>}
        <p className="flex gap-4 pt-1"><Link href={`/evaluations/new?supplier=${s.id}`} className="font-medium text-blue-700 hover:underline">Start evaluation</Link><Link href={`/evaluations/questionnaires?supplier=${s.id}`} className="font-medium text-blue-700 hover:underline">Send questionnaire</Link></p>
      </div>
    </section>
  );
}
