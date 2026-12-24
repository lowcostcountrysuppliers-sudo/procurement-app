import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { getQuestionnaires } from "@/lib/evaluations";
import { asQuestions } from "@/lib/evaluation-shared";
import { SettingsHeader } from "../ui";
import { deleteQuestionnaire } from "../evaluation/actions";
import { QuestionnaireForm } from "./questionnaire-form";

export default async function QuestionnaireSettingsPage({ searchParams }: { searchParams: Promise<{ id?: string; saved?: string; deleted?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "evaluations")) redirect("/dashboard");
  const sp = await searchParams;
  const list = await getQuestionnaires(user.tenantId);
  const current = sp.id === "new" ? null : (list.find((q) => q.id === sp.id) ?? list[0]);
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm ${on ? "border-blue-600 bg-blue-50 font-medium text-blue-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`;
  return (
    <div className="max-w-4xl space-y-5">
      <SettingsHeader title="Supplier questionnaires" intro="Yes/No questions that suppliers answer through a link in an email. Questionnaires you already sent do not change." saved={sp.saved && "the questionnaire"} />
      {sp.deleted && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Questionnaire deleted. Answers you already received are kept.</p>}
      <nav className="flex flex-wrap gap-2">
        {list.map((q) => <Link key={q.id} href={`/settings/questionnaires?id=${q.id}`} className={chip(q.id === current?.id)}>{q.name}</Link>)}
        <Link href="/settings/questionnaires?id=new" className={chip(!current)}>+ New questionnaire</Link>
      </nav>
      <QuestionnaireForm key={`${current?.id ?? "new"}-${current?.updatedAt.toISOString() ?? ""}`} id={current?.id ?? ""} name={current?.name ?? ""} intro={current?.intro ?? ""} questions={asQuestions(current?.questions)} />
      {current && list.length > 1 && (
        <details className="text-sm"><summary className="cursor-pointer text-red-600">Delete this questionnaire</summary>
          <form action={deleteQuestionnaire} className="mt-2"><input type="hidden" name="id" value={current.id} /><button className="rounded-md bg-red-600 px-3 py-2 font-medium text-white hover:bg-red-700">Yes, delete “{current.name}”</button></form>
        </details>
      )}
    </div>
  );
}
