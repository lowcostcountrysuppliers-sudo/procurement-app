"use server";

import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { moduleOn } from "@/lib/modules";
import { decodeScorer, scorerOptions } from "@/lib/evaluations";
import type { Question } from "@/lib/evaluation-shared";

type State = { error?: string };
async function requireAdmin() {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "evaluations")) redirect("/dashboard");
  return user;
}
function readRows(fd: FormData): Record<string, unknown>[] {
  try { const v = JSON.parse(String(fd.get("rows") ?? "")); return Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []; } catch { return []; }
}
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export async function saveEvaluationSettings(_prev: State, fd: FormData): Promise<State> {
  const user = await requireAdmin();
  const people = await scorerOptions(user.tenantId);
  const rows = [];
  for (const r of readRows(fd).slice(0, 30)) {
    const name = str(r.name, 80), weight = Number(r.weight), scorer = decodeScorer(String(r.scorer ?? ""), people);
    if (!name) return { error: "Every criterion needs a name." };
    if (!Number.isInteger(weight) || weight < 1 || weight > 100) return { error: `The weight of "${name}" must be a whole number from 1 to 100.` };
    if (!scorer) return { error: `Choose who scores "${name}".` };
    rows.push({ tenantId: user.tenantId, name, help: str(r.help, 300) || null, weight, ...scorer, sortOrder: rows.length });
  }
  if (!rows.length) return { error: "Keep at least one criterion." };
  if (new Set(rows.map((r) => r.name.toLowerCase())).size < rows.length) return { error: "Two criteria have the same name." };
  const sum = rows.reduce((s, r) => s + r.weight, 0);
  if (sum !== 100) return { error: `The weights add up to ${sum}%. They must add up to 100%.` };
  const green = Number(fd.get("green")), amber = Number(fd.get("amber"));
  if (!(amber >= 1 && green > amber && green <= 10)) return { error: "The green limit must be above the amber limit, and both between 1 and 10." };
  const evalReminderDays = Number(fd.get("evalReminderDays")), auditReminderDays = Number(fd.get("auditReminderDays"));
  if (![evalReminderDays, auditReminderDays].every((n) => Number.isInteger(n) && n >= 0 && n <= 180)) return { error: "Reminder days must be a whole number from 0 to 180." };
  await db.$transaction([
    db.evalCriterion.deleteMany({ where: { tenantId: user.tenantId } }),
    db.evalCriterion.createMany({ data: rows }),
    db.tenant.update({ where: { id: user.tenantId }, data: { evalGreenFrom: green.toFixed(1), evalAmberFrom: amber.toFixed(1), evalReminderDays, auditReminderDays } }),
  ]);
  await audit({ tenantId: user.tenantId, userId: user.id, action: "evaluation.settings_changed", details: { criteria: rows.map((r) => `${r.name} ${r.weight}%`) } });
  redirect("/settings/evaluation?saved=1");
}

export async function saveQuestionnaire(_prev: State, fd: FormData): Promise<State> {
  const user = await requireAdmin();
  const id = str(fd.get("id"), 40), name = str(fd.get("name"), 100);
  if (!name) return { error: "Give the questionnaire a name." };
  const questions: Question[] = [];
  for (const r of readRows(fd).slice(0, 200)) {
    const text = str(r.text, 500), section = str(r.section, 80);
    if (!text) return { error: "Every question needs a text. Remove the empty ones." };
    if (!section) return { error: "Every section needs a name." };
    questions.push({ section, text, good: r.good === "no" ? "no" : "yes" });
  }
  if (!questions.length) return { error: "Add at least one question." };
  const data = { name, intro: str(fd.get("intro"), 1000) || null, questions };
  let savedId = id;
  try {
    if (id) {
      const { count } = await db.questionnaire.updateMany({ where: { id, tenantId: user.tenantId }, data });
      if (!count) return { error: "Questionnaire not found." };
    } else savedId = (await db.questionnaire.create({ data: { ...data, tenantId: user.tenantId } })).id;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { error: `There is already a questionnaire called "${name}".` };
    throw e;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "questionnaire.updated" : "questionnaire.created", entityType: "Questionnaire", entityId: savedId, details: { name } });
  redirect(`/settings/questionnaires?id=${savedId}&saved=1`);
}

export async function deleteQuestionnaire(fd: FormData) {
  const user = await requireAdmin();
  const { count } = await db.questionnaire.deleteMany({ where: { id: str(fd.get("id"), 40), tenantId: user.tenantId } });
  if (count) await audit({ tenantId: user.tenantId, userId: user.id, action: "questionnaire.removed", entityType: "Questionnaire" });
  redirect("/settings/questionnaires?deleted=1");
}
