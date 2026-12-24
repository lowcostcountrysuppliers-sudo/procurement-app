import { db } from "@/lib/db";
import { formatDate } from "@/lib/po";
import { asQuestions } from "@/lib/evaluation-shared";
import { AnswerForm } from "./answer-form";

export const metadata = { title: "Supplier questionnaire", robots: { index: false } };

export default async function PublicQuestionnairePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = token.length > 20 ? await db.questionnaireRequest.findUnique({ where: { token }, include: { tenant: { select: { name: true } }, supplier: { select: { name: true } } } }) : null;
  const box = "mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm";
  if (!r) return <div className={`${box} mt-10`}><h1 className="text-lg font-semibold">This link is no longer active.</h1><p className="mt-2 text-sm text-slate-600">Please ask the sender for a new link.</p></div>;
  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50 to-slate-100 px-4 py-8">
      <div className={box}>
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-lg font-semibold text-white">{r.tenant.name.slice(0, 1).toUpperCase()}</div>
          <div>
            <p className="text-sm text-slate-500">{r.tenant.name} · Supplier questionnaire</p>
            <h1 className="text-2xl font-semibold text-slate-900">{r.name}</h1>
            <p className="text-sm text-slate-600">{r.supplier.name}{!r.submittedAt && ` · please answer by ${formatDate(r.deadline)}`}</p>
          </div>
        </div>
        {r.submittedAt
          ? <p className="mt-5 rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">Thank you. Your answers were sent to {r.tenant.name} on {formatDate(r.submittedAt)}. There is nothing more to do.</p>
          : r.intro && <p className="mt-5 whitespace-pre-wrap rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900">{r.intro}</p>}
      </div>
      {!r.submittedAt && <AnswerForm token={token} name={r.recipientName ?? ""} company={r.tenant.name} questions={asQuestions(r.questions).map((q) => ({ section: q.section, text: q.text }))} />}
    </div>
  );
}
