"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { asQuestions, questionnaireScore, type Answer } from "@/lib/evaluation-shared";
import { emailQuestionnaireAnswered } from "@/lib/evaluation-mail";

// Public: a supplier sends the answers through the secret link, once.
export async function submitAnswers(_prev: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const token = String(fd.get("token") ?? "");
  const r = token.length > 20 ? await db.questionnaireRequest.findUnique({ where: { token } }) : null;
  if (!r) return { error: "This link is no longer active. Please ask the sender for a new one." };
  if (r.submittedAt) return { error: "The answers were already sent. Thank you." };
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  const questions = asQuestions(r.questions);
  const answers: Answer[] = [];
  for (let i = 0; i < questions.length; i++) {
    const a = String(fd.get(`a_${i}`) ?? "");
    if (a !== "yes" && a !== "no" && a !== "na") return { error: `Please answer every question. Missing: "${questions[i].text}"` };
    answers.push({ a, comment: String(fd.get(`c_${i}`) ?? "").trim().slice(0, 1000) });
  }
  if (!name) return { error: "Please enter your name." };
  const { count } = await db.questionnaireRequest.updateMany({ where: { id: r.id, submittedAt: null }, data: { answers, score: questionnaireScore(questions, answers).total, submittedAt: new Date(), submittedBy: name } });
  if (!count) return { error: "The answers were already sent. Thank you." };
  await audit({ tenantId: r.tenantId, action: "questionnaire.answered", entityType: "QuestionnaireRequest", entityId: r.id, details: { supplierId: r.supplierId, by: name } });
  after(() => emailQuestionnaireAnswered(r.id));
  redirect(`/questionnaire/${token}`);
}
