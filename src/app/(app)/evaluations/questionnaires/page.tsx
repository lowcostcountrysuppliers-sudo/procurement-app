import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { formatDate, isoDate } from "@/lib/po";
import { canManageEvaluations, getQuestionnaires, supplierRecipient } from "@/lib/evaluations";
import { TONE_TEXT, asQuestions, percentTone } from "@/lib/evaluation-shared";
import { EvaluationHeader, Notice, secondary } from "../ui";
import { SendForm } from "./send-form";

export default async function QuestionnairesPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; supplier?: string }> }) {
  const user = await requireUser();
  if (!canManageEvaluations(user)) redirect("/evaluations");
  const sp = await searchParams;
  const now = today();
  const [questionnaires, suppliers, requests] = await Promise.all([
    getQuestionnaires(user.tenantId),
    db.supplier.findMany({ where: { tenantId: user.tenantId, status: { not: "ARCHIVED" } }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, contacts: true } }),
    db.questionnaireRequest.findMany({ where: { tenantId: user.tenantId }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, name: true, deadline: true, score: true, submittedAt: true, recipientEmail: true, supplier: { select: { name: true } } } }),
  ]);
  return (
    <div className="max-w-6xl space-y-5">
      <EvaluationHeader active="questionnaires">{hasPermission(user, "admin.settings") && <Link href="/settings/questionnaires" className={secondary}>Edit questions</Link>}</EvaluationHeader>
      <Notice msg={sp.msg} error={sp.error} />
      <SendForm questionnaires={questionnaires.map((q) => ({ id: q.id, name: `${q.name} (${asQuestions(q.questions).length} questions)` }))} suppliers={suppliers.map((s) => ({ id: s.id, name: s.name, to: supplierRecipient(s) }))} supplierId={sp.supplier ?? ""} minDate={isoDate(now)} deadline={isoDate(new Date(now.getTime() + 14 * 86_400_000))} />
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Supplier", "Questionnaire", "Sent to", "Deadline", "Result", "Status"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {requests.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-4 py-3"><Link href={`/evaluations/questionnaires/${r.id}`} className="font-medium text-blue-700 hover:underline">{r.supplier.name}</Link></td>
                <td className="px-4 py-3 text-slate-700">{r.name}</td>
                <td className="px-4 py-3 text-slate-700">{r.recipientEmail}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-700">{formatDate(r.deadline)}</td>
                <td className={`px-4 py-3 font-semibold ${TONE_TEXT[percentTone(r.score)]}`}>{r.score == null ? "–" : `${r.score}%`}</td>
                <td className="whitespace-nowrap px-4 py-3">{r.submittedAt ? <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">Answered</span> : r.deadline < now ? <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Late</span> : <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Waiting for supplier</span>}</td>
              </tr>
            ))}
            {!requests.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No questionnaires sent yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
