"use server";

import { randomBytes } from "node:crypto";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { addMonths, today } from "@/lib/dates";
import { formatDate } from "@/lib/po";
import { asQuestions, parsePeriod, weightedTotal } from "@/lib/evaluation-shared";
import { canManageEvaluations, decodeScorer, getCriteria, getQuestionnaires, myDepartments, resolveScorer, scoreIsMine, scorerOptions } from "@/lib/evaluations";
import { emailAction, emailEvaluationDone, emailEvaluators, emailQuestionnaire, emailResultToSupplier } from "@/lib/evaluation-mail";

export type FormState = { error?: string };
const DAY = 86_400_000;
const text = (fd: FormData, k: string, max = 2000) => String(fd.get(k) ?? "").trim().slice(0, max);
const go = (path: string, m: { msg?: string; error?: string }): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams(m as Record<string, string>)}`);

function readDate(v: string) {
  const d = /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(`${v}T00:00:00Z`) : null;
  return d && !Number.isNaN(d.getTime()) && d.getUTCFullYear() > 1990 && d.getUTCFullYear() < 2100 ? d : null;
}
// Something due within the reminder time gets no extra reminder: the first email is recent enough.
const alreadyReminded = (due: Date, days: number) => (due.getTime() - today().getTime() <= days * DAY ? new Date() : null);

async function requireManager() {
  const user = await requireUser();
  if (!canManageEvaluations(user)) redirect("/dashboard");
  return user;
}

export async function startEvaluations(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireManager();
  const period = parsePeriod(text(fd, "period", 10));
  if (!period) return { error: "Choose a period." };
  const deadline = readDate(text(fd, "deadline"));
  if (!deadline || deadline < today()) return { error: "The deadline must be today or later." };
  const ids = [...new Set(fd.getAll("supplier").map(String))];
  if (!ids.length) return { error: "Tick at least one supplier." };
  if (ids.length > 500) return { error: "Please start at most 500 evaluations at a time." };
  const suppliers = await db.supplier.findMany({ where: { id: { in: ids }, tenantId: user.tenantId, evaluations: { none: { period: period.label } } }, select: { id: true } });
  if (!suppliers.length) return { error: `These suppliers already have an evaluation for ${period.label}.` };

  const [criteria, people] = await Promise.all([getCriteria(user.tenantId), scorerOptions(user.tenantId)]);
  const scores: { name: string; help: string | null; weight: number; sortOrder: number; userId: string | null; departmentName: string | null }[] = [];
  for (const c of criteria) {
    const choice = decodeScorer(text(fd, `scorer_${c.id}`, 200), people);
    if (!choice) return { error: `Choose who scores "${c.name}".` };
    scores.push({ name: c.name, help: c.help, weight: c.weight, sortOrder: c.sortOrder, ...resolveScorer(choice, people, user.id) });
  }
  const t = user.tenant;
  let created: string[];
  try {
    created = (await db.$transaction(suppliers.map((s) => db.supplierEvaluation.create({
      data: {
        tenantId: user.tenantId, supplierId: s.id, period: period.label, periodFrom: period.from, periodTo: period.to, deadline, createdById: user.id,
        greenFrom: t.evalGreenFrom, amberFrom: t.evalAmberFrom, remindedAt: alreadyReminded(deadline, t.evalReminderDays), scores: { create: scores },
      },
      select: { id: true },
    })))).map((e) => e.id);
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { error: "Someone else just started one of these evaluations. Please reload the page." };
    throw e;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "evaluation.started", entityType: "SupplierEvaluation", details: { number: period.label, suppliers: created.length } });
  after(() => emailEvaluators(user.tenantId, created, "start"));
  revalidatePath("/evaluations");
  return go("/evaluations?tab=all", { msg: `${created.length} evaluation${created.length === 1 ? "" : "s"} started for ${period.label}. The evaluators get an email.` });
}

const MAX_FILE = 10 * 1024 * 1024;

// Saves the scores this user is responsible for, as a draft or for good. When the last score is in, the total is calculated.
export async function saveScores(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = text(fd, "id", 40);
  const submit = fd.get("op") === "submit";
  const departments = await myDepartments(user.id);
  const e = await db.supplierEvaluation.findFirst({ where: { id, tenantId: user.tenantId }, include: { scores: { omit: { fileData: true }, orderBy: { sortOrder: "asc" } } } });
  if (!e || user.tenant.modulesOff.includes("evaluations")) return { error: "Evaluation not found." };
  if (e.status !== "PENDING") return { error: "This evaluation is already finished." };
  const mine = e.scores.filter((s) => !s.submittedAt && scoreIsMine(s, user.id, departments));
  if (!mine.length) return { error: "You have no scores to give here." };

  const updates: { id: string; data: Record<string, unknown> }[] = [];
  for (const s of mine) {
    const raw = text(fd, `score_${s.id}`, 5);
    const score = raw === "" ? null : Number(raw);
    if (score !== null && !(Number.isInteger(score) && score >= 1 && score <= 10)) return { error: `The score for "${s.name}" must be from 1 to 10.` };
    if (submit && score === null) return { error: `Please give a score for "${s.name}".` };
    const file = fd.get(`file_${s.id}`);
    const data: Record<string, unknown> = { score, comment: text(fd, `comment_${s.id}`) || null, scoredById: user.id, submittedAt: submit ? new Date() : null };
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_FILE) return { error: `${file.name} is larger than 10 MB.` };
      Object.assign(data, { fileName: file.name.slice(0, 200), fileMime: file.type || "application/octet-stream", fileSize: file.size, fileData: new Uint8Array(await file.arrayBuffer()) });
    } else if (fd.get(`nofile_${s.id}`) === "1") Object.assign(data, { fileName: null, fileMime: null, fileSize: null, fileData: null });
    updates.push({ id: s.id, data });
  }

  const result = await db.$transaction(async (tx) => {
    // One evaluator at a time, so two people submitting together cannot both miss that the evaluation is complete.
    await tx.$queryRaw`SELECT id FROM "SupplierEvaluation" WHERE id = ${id} FOR UPDATE`;
    for (const u of updates) {
      const { count } = await tx.evaluationScore.updateMany({ where: { id: u.id, submittedAt: null, evaluation: { status: "PENDING" } }, data: u.data });
      if (!count) return "taken" as const;
    }
    const rows = await tx.evaluationScore.findMany({ where: { evaluationId: id }, select: { score: true, weight: true, submittedAt: true } });
    if (!rows.every((r) => r.submittedAt && r.score != null)) return "open" as const;
    await tx.supplierEvaluation.update({ where: { id }, data: { status: "SUBMITTED", submittedAt: new Date(), total: weightedTotal(rows.map((r) => ({ score: r.score!, weight: r.weight }))) } });
    return "finished" as const;
  });
  if (result === "taken") return { error: "A colleague has already submitted these scores. Please reload the page." };
  if (submit) await audit({ tenantId: user.tenantId, userId: user.id, action: result === "finished" ? "evaluation.finished" : "evaluation.scored", entityType: "SupplierEvaluation", entityId: id, details: { number: e.period, supplierId: e.supplierId } });
  if (result === "finished") after(() => emailEvaluationDone(id));
  revalidatePath("/evaluations");
  return go(`/evaluations/${id}`, { msg: !submit ? "Draft saved. Submit it when you are ready." : result === "finished" ? "All scores are in. The evaluation is finished." : "Thank you, your scores are submitted." });
}

// Everything buyers and admins can do with one evaluation.
export async function evaluationAction(fd: FormData) {
  const user = await requireManager();
  const id = text(fd, "id", 40), op = text(fd, "op", 20);
  const path = `/evaluations/${id}`;
  const e = await db.supplierEvaluation.findFirst({ where: { id, tenantId: user.tenantId }, include: { supplier: true } });
  if (!e) return go("/evaluations", { error: "Evaluation not found." });
  const log = (action: string, details: Record<string, string> = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `evaluation.${action}`, entityType: "SupplierEvaluation", entityId: id, details: { number: e.period, supplierId: e.supplierId, ...details } });

  if (op === "reassign") {
    const choice = decodeScorer(text(fd, "scorer", 200), await scorerOptions(user.tenantId));
    if (!choice || (!choice.userId && !choice.departmentName)) return go(path, { error: "Choose who should score it." });
    const people = await scorerOptions(user.tenantId);
    if (choice.departmentName && !people.departments.find((d) => d.name === choice.departmentName)?.members) return go(path, { error: `Nobody is in the ${choice.departmentName} department yet. Choose a person instead.` });
    const { count } = await db.evaluationScore.updateMany({ where: { id: text(fd, "scoreId", 40), evaluationId: id, submittedAt: null, evaluation: { status: "PENDING" } }, data: choice });
    if (!count) return go(path, { error: "This score was already submitted." });
    await log("reassigned");
    after(() => emailEvaluators(user.tenantId, [id], "start"));
    return go(path, { msg: "Changed. Everyone who still has to score gets an email." });
  }
  if (op === "remind") {
    if (e.status !== "PENDING") return go(path, { error: "This evaluation is already finished." });
    after(() => emailEvaluators(user.tenantId, [id], "reminder"));
    return go(path, { msg: "Reminder sent to everyone who still has to score." });
  }
  if (op === "deadline") {
    const deadline = readDate(text(fd, "deadline"));
    if (!deadline || deadline < today()) return go(path, { error: "The deadline must be today or later." });
    await db.supplierEvaluation.updateMany({ where: { id, status: "PENDING" }, data: { deadline, remindedAt: alreadyReminded(deadline, user.tenant.evalReminderDays) } });
    await log("deadline_changed", { deadline: formatDate(deadline) });
    return go(path, { msg: "Deadline changed." });
  }
  if (op === "reopen") {
    const { count } = await db.supplierEvaluation.updateMany({ where: { id, status: "SUBMITTED" }, data: { status: "PENDING", total: null, submittedAt: null, sentAt: null, sentTo: null } });
    if (!count) return go(path, { error: "This evaluation is not finished yet." });
    await db.evaluationScore.updateMany({ where: { evaluationId: id }, data: { submittedAt: null } });
    await log("reopened");
    after(() => emailEvaluators(user.tenantId, [id], "start"));
    return go(path, { msg: "Reopened. The evaluators can change their scores and submit again." });
  }
  if (op === "delete") {
    await db.supplierEvaluation.delete({ where: { id } });
    await log("deleted");
    revalidatePath("/evaluations");
    return go("/evaluations?tab=all", { msg: `The ${e.period} evaluation of ${e.supplier.name} was deleted.` });
  }
  if (op === "send") {
    if (e.status !== "SUBMITTED") return go(path, { error: "Finish the evaluation first." });
    const email = z.email().safeParse(text(fd, "email", 200).toLowerCase());
    if (!email.success) return go(path, { error: "Enter the supplier's email address." });
    const ok = await emailResultToSupplier(id, { email: email.data, name: text(fd, "name", 100) }, text(fd, "message"), user);
    if (!ok) return go(path, { error: "The email could not be sent. Please check the email settings, or try again later." });
    await db.supplierEvaluation.update({ where: { id }, data: { sentAt: new Date(), sentTo: email.data } });
    await log("sent_to_supplier", { to: email.data });
    return go(path, { msg: `Result sent to ${email.data}.` });
  }
  return go(path, {});
}

export async function addAction(fd: FormData) {
  const user = await requireManager();
  const evaluationId = text(fd, "evaluationId", 40);
  const e = await db.supplierEvaluation.findFirst({ where: { id: evaluationId, tenantId: user.tenantId } });
  if (!e) return go("/evaluations", { error: "Evaluation not found." });
  const path = `/evaluations/${e.id}`;
  const description = text(fd, "description"), dueDate = readDate(text(fd, "dueDate"));
  const owner = await db.user.findFirst({ where: { id: text(fd, "ownerId", 40), tenantId: user.tenantId, isActive: true } });
  if (!description) return go(path, { error: "Describe what the supplier must improve." });
  if (!owner) return go(path, { error: "Choose the responsible person." });
  if (!dueDate || dueDate < today()) return go(path, { error: "The due date must be today or later." });
  const a = await db.improvementAction.create({ data: { tenantId: user.tenantId, supplierId: e.supplierId, evaluationId: e.id, description, ownerId: owner.id, dueDate, createdById: user.id, remindedAt: alreadyReminded(dueDate, user.tenant.evalReminderDays) } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "improvement.created", entityType: "ImprovementAction", entityId: a.id, details: { supplierId: e.supplierId } });
  if (owner.id !== user.id) after(() => emailAction(a.id, "start"));
  return go(path, { msg: `Improvement action added for ${owner.name}.` });
}

// The responsible person, a buyer or an admin closes or reopens an action; only buyers and admins remove one.
export async function updateAction(fd: FormData) {
  const user = await requireUser();
  const manage = canManageEvaluations(user), op = text(fd, "op", 10);
  const a = await db.improvementAction.findFirst({ where: { id: text(fd, "id", 40), tenantId: user.tenantId } });
  const from = text(fd, "from", 60);
  const path = /^\/evaluations\/[a-z0-9]+$/.test(from) ? from : "/evaluations/actions";
  if (!a || user.tenant.modulesOff.includes("evaluations") || (!manage && a.ownerId !== user.id) || (op === "delete" && !manage)) return go("/evaluations/actions", { error: "You cannot change this action." });
  if (op === "delete") await db.improvementAction.delete({ where: { id: a.id } });
  else await db.improvementAction.update({ where: { id: a.id }, data: op === "done" ? { doneAt: new Date(), doneNote: text(fd, "note", 500) || null } : { doneAt: null, doneNote: null } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: `improvement.${op === "delete" ? "deleted" : op === "done" ? "done" : "reopened"}`, entityType: "ImprovementAction", entityId: a.id, details: { supplierId: a.supplierId } });
  return go(path, { msg: op === "delete" ? "Action removed." : op === "done" ? "Action marked as done." : "Action is open again." });
}

// ---- Supplier audit dates ----
export async function saveAudit(fd: FormData) {
  const user = await requireManager();
  const s = await db.supplier.findFirst({ where: { id: text(fd, "id", 40), tenantId: user.tenantId } });
  if (!s) return go("/evaluations/audits", { error: "Supplier not found." });
  const list = text(fd, "back", 300);
  const path = fd.get("from") === "supplier" ? `/suppliers/${s.id}` : `/evaluations/audits${list ? `?${new URLSearchParams(list)}` : ""}`;
  const lastRaw = text(fd, "last"), plannedRaw = text(fd, "planned");
  const last = readDate(lastRaw);
  let planned = readDate(plannedRaw);
  if ((lastRaw && !last) || (plannedRaw && !planned)) return go(path, { error: "Please check the dates." });
  if (last && last > today()) return go(path, { error: "The last audit date cannot be in the future. Use the planned date instead." });
  let msg = `Audit dates of ${s.name} saved.`;
  let auditExempt = !planned;
  if (fd.get("op") === "remove") {
    planned = null; auditExempt = true;
    msg = `Planned audit of ${s.name} removed.`;
  } else if (last && last.getTime() !== s.lastAuditDate?.getTime() && planned?.getTime() === s.plannedAuditDate?.getTime()) {
    // A new audit was entered and the plan was left alone: plan the next one a year later.
    planned = addMonths(last, 12); auditExempt = false;
    msg = `Audit of ${s.name} saved. The next one is planned for ${formatDate(planned)}.`;
  } else if (!planned && !s.plannedAuditDate && !s.auditExempt) auditExempt = false; // nothing was planned before either
  await db.supplier.update({ where: { id: s.id }, data: { lastAuditDate: fd.get("op") === "remove" ? s.lastAuditDate : last, plannedAuditDate: planned, auditExempt } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "supplier.audit_dates_changed", entityType: "Supplier", entityId: s.id, details: { last: formatDate(last), planned: formatDate(planned) } });
  revalidatePath("/evaluations/audits");
  return go(path, { msg });
}

// Gives every active supplier without a plan the same first audit date.
export async function planAllAudits(fd: FormData) {
  const user = await requireManager();
  const date = readDate(text(fd, "date"));
  if (!date || date < today()) return go("/evaluations/audits", { error: "Choose a date from today on." });
  const { count } = await db.supplier.updateMany({ where: { tenantId: user.tenantId, status: "ACTIVE", plannedAuditDate: null, auditExempt: false }, data: { plannedAuditDate: date } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "supplier.audits_planned", details: { count, date: formatDate(date) } });
  revalidatePath("/evaluations/audits");
  return go("/evaluations/audits", { msg: `Audit planned on ${formatDate(date)} for ${count} supplier${count === 1 ? "" : "s"}.` });
}

// ---- Questionnaires ----
export async function sendQuestionnaire(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireManager();
  const [supplier, questionnaire] = await Promise.all([
    db.supplier.findFirst({ where: { id: text(fd, "supplierId", 40), tenantId: user.tenantId, status: { not: "ARCHIVED" } } }),
    getQuestionnaires(user.tenantId).then((l) => l.find((q) => q.id === text(fd, "questionnaireId", 40))),
  ]);
  if (!supplier) return { error: "Choose a supplier." };
  if (!questionnaire) return { error: "Choose a questionnaire." };
  const email = z.email().safeParse(text(fd, "email", 200).toLowerCase());
  if (!email.success) return { error: "Enter the supplier's email address." };
  const deadline = readDate(text(fd, "deadline"));
  if (!deadline || deadline < today()) return { error: "The deadline must be today or later." };
  const r = await db.questionnaireRequest.create({
    data: {
      tenantId: user.tenantId, supplierId: supplier.id, questionnaireId: questionnaire.id, name: questionnaire.name, intro: questionnaire.intro, questions: asQuestions(questionnaire.questions),
      token: randomBytes(24).toString("base64url"), recipientName: text(fd, "name", 100) || null, recipientEmail: email.data, deadline, createdById: user.id, remindedAt: alreadyReminded(deadline, user.tenant.evalReminderDays),
    },
  });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "questionnaire.sent", entityType: "QuestionnaireRequest", entityId: r.id, details: { supplierId: supplier.id, to: email.data } });
  const ok = await emailQuestionnaire(r.id, "start");
  return go(`/evaluations/questionnaires/${r.id}`, ok ? { msg: `Questionnaire sent to ${email.data}.` } : { error: "The questionnaire is ready, but the email could not be sent. Copy the link below and send it yourself." });
}

export async function questionnaireAction(fd: FormData) {
  const user = await requireManager();
  const r = await db.questionnaireRequest.findFirst({ where: { id: text(fd, "id", 40), tenantId: user.tenantId } });
  if (!r) return go("/evaluations/questionnaires", { error: "Questionnaire not found." });
  const path = `/evaluations/questionnaires/${r.id}`;
  if (fd.get("op") === "delete") {
    await db.questionnaireRequest.delete({ where: { id: r.id } });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "questionnaire.deleted", entityType: "QuestionnaireRequest", entityId: r.id, details: { supplierId: r.supplierId } });
    return go("/evaluations/questionnaires", { msg: "Questionnaire deleted. Its link no longer works." });
  }
  if (r.submittedAt) return go(path, { error: "The supplier has already answered." });
  const ok = await emailQuestionnaire(r.id, "reminder");
  return go(path, ok ? { msg: `Reminder sent to ${r.recipientEmail}.` } : { error: "The email could not be sent. Copy the link below and send it yourself." });
}
