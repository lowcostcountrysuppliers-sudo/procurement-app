import "server-only";
import { db } from "@/lib/db";
import { APP_URL, emailEnabled, nameCase, sendMail } from "@/lib/email";
import { formatDate } from "@/lib/po";
import { today } from "@/lib/dates";
import { blockedTenantIds } from "@/lib/subscription";
import { scorerOptions, scorersOf } from "@/lib/evaluations";

const DAY = 86_400_000;
const hello = (name: string) => `Hello ${nameCase(name)},`;
const dear = (name: string | null | undefined) => `Dear ${name ? nameCase(name) : "Sir or Madam"},`;
const signed = (company: string) => `${company} purchasing`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

type Kind = "start" | "reminder";
// One email per evaluator, listing every supplier they still have to score.
export async function emailEvaluators(tenantId: string, evaluationIds: string[], kind: Kind) {
  const [evals, people, tenant] = await Promise.all([
    db.supplierEvaluation.findMany({ where: { id: { in: evaluationIds }, tenantId, status: "PENDING" }, include: { supplier: { select: { name: true } }, scores: { select: { submittedAt: true, userId: true, departmentName: true } } }, orderBy: { supplier: { name: "asc" } } }),
    scorerOptions(tenantId), db.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
  ]);
  const todo = new Map<string, typeof evals>();
  for (const e of evals) {
    const ids = new Set(e.scores.filter((s) => !s.submittedAt).flatMap((s) => scorersOf(s, people).map((p) => p.id)));
    for (const id of ids) todo.set(id, [...(todo.get(id) ?? []), e]);
  }
  for (const [id, list] of todo) {
    const person = people.people.find((p) => p.id === id)!;
    const deadline = formatDate(list.map((e) => e.deadline).sort((a, b) => +a - +b)[0]);
    await sendMail({
      to: person.email,
      subject: kind === "start" ? `Please score ${plural(list.length, "supplier")} by ${deadline}` : `Reminder: supplier evaluation due ${deadline}`,
      lines: [
        hello(person.name),
        `${kind === "start" ? "Please give your scores for" : "Your scores are still missing for"} the following ${list.length === 1 ? "supplier" : "suppliers"}. It takes a few minutes per supplier.`,
        list.map((e) => `${e.supplier.name} (${e.period}), by ${formatDate(e.deadline)}`).join("\n"),
      ],
      button: { label: "Give my scores", url: list.length === 1 ? `${APP_URL}/evaluations/${list[0].id}` : `${APP_URL}/evaluations?tab=mine` },
      closing: signed(tenant.name),
    });
  }
}

export async function emailEvaluationDone(evaluationId: string) {
  const e = await db.supplierEvaluation.findUniqueOrThrow({ where: { id: evaluationId }, include: { supplier: true, tenant: true } });
  const starter = await db.user.findFirst({ where: { id: e.createdById, isActive: true } });
  if (!starter) return;
  const red = Number(e.total) < Number(e.amberFrom);
  await sendMail({
    to: starter.email, subject: `Evaluation finished: ${e.supplier.name} scored ${Number(e.total)} / 10`,
    lines: [hello(starter.name), `Everyone has scored ${e.supplier.name} for ${e.period}. The total is ${Number(e.total)} out of 10.`, ...(red ? ["This is a red score. Please add an improvement action with a responsible person and a due date."] : [])],
    button: { label: "Open the evaluation", url: `${APP_URL}/evaluations/${e.id}` }, closing: signed(e.tenant.name),
  });
}

export async function emailAction(actionId: string, kind: Kind) {
  const a = await db.improvementAction.findUniqueOrThrow({ where: { id: actionId }, include: { owner: true, supplier: true, tenant: true } });
  if (!a.owner.isActive) return;
  await sendMail({
    to: a.owner.email, subject: `${kind === "start" ? "Improvement action for you" : "Reminder: improvement action"}: ${a.supplier.name}, due ${formatDate(a.dueDate)}`,
    lines: [hello(a.owner.name), `You are responsible for this improvement action with ${a.supplier.name}:`, a.description, `Due date: ${formatDate(a.dueDate)}`],
    button: { label: "Open improvement actions", url: `${APP_URL}/evaluations/actions` }, closing: signed(a.tenant.name),
  });
}

export async function emailQuestionnaire(requestId: string, kind: Kind) {
  const r = await db.questionnaireRequest.findUniqueOrThrow({ where: { id: requestId }, include: { supplier: true, tenant: true } });
  const sender = await db.user.findUnique({ where: { id: r.createdById } });
  return sendMail({
    to: r.recipientEmail, subject: `${kind === "start" ? "Questionnaire" : "Reminder: questionnaire"} from ${r.tenant.name}: ${r.name}`,
    lines: [
      dear(r.recipientName),
      kind === "start" ? `${r.tenant.name} asks ${r.supplier.name} to answer a short supplier questionnaire: ${r.name}.` : `We have not received your answers to our supplier questionnaire yet: ${r.name}.`,
      `Please send your answers by ${formatDate(r.deadline)}. You do not need an account or a password.`,
    ],
    button: { label: "Answer the questionnaire", url: `${APP_URL}/questionnaire/${r.token}` },
    replyTo: sender?.email, fromName: `${sender ? nameCase(sender.name) : "Purchasing"} (${r.tenant.name})`, closing: `${sender ? `${nameCase(sender.name)}\n` : ""}${r.tenant.name}`,
  });
}

export async function emailQuestionnaireAnswered(requestId: string) {
  const r = await db.questionnaireRequest.findUniqueOrThrow({ where: { id: requestId }, include: { supplier: true, tenant: true } });
  const sender = await db.user.findFirst({ where: { id: r.createdById, isActive: true } });
  if (!sender) return;
  await sendMail({
    to: sender.email, subject: `${r.supplier.name} answered the questionnaire${r.score == null ? "" : `: ${r.score}%`}`,
    lines: [hello(sender.name), `${r.submittedBy} from ${r.supplier.name} answered "${r.name}".${r.score == null ? "" : ` The result is ${r.score}%.`}`],
    button: { label: "See the answers", url: `${APP_URL}/evaluations/questionnaires/${r.id}` }, closing: signed(r.tenant.name),
  });
}

// The supplier gets the scores only, never the internal comments.
export async function emailResultToSupplier(evaluationId: string, to: { email: string; name: string }, message: string, sender: { name: string; email: string }) {
  const e = await db.supplierEvaluation.findUniqueOrThrow({ where: { id: evaluationId }, include: { supplier: true, tenant: true, scores: { orderBy: { sortOrder: "asc" }, select: { name: true, score: true, weight: true } } } });
  return sendMail({
    to: to.email, subject: `Your supplier evaluation ${e.period} from ${e.tenant.name}: ${Number(e.total)} / 10`,
    lines: [
      dear(to.name), `We have evaluated ${e.supplier.name} for ${e.period}. Your total score is ${Number(e.total)} out of 10.`,
      e.scores.map((s) => `${s.name}: ${s.score} / 10 (weight ${s.weight}%)`).join("\n"),
      ...(message ? [message] : []), "If you have questions, please reply to this email.",
    ],
    replyTo: sender.email, fromName: `${nameCase(sender.name)} (${e.tenant.name})`, closing: `${nameCase(sender.name)}\n${e.tenant.name}`,
  });
}

// Daily reminders. Each item is marked first, so nothing is emailed twice.
export async function runEvaluationReminders() {
  if (!emailEnabled()) return { sent: 0 };
  const now = today();
  const tenants = await db.tenant.findMany({ where: { id: { notIn: await blockedTenantIds() }, NOT: { modulesOff: { has: "evaluations" } } } });
  let sent = 0;
  for (const t of tenants) {
    if (t.evalReminderDays > 0) {
      const due = { lte: new Date(now.getTime() + t.evalReminderDays * DAY) };
      const mark = { remindedAt: new Date() };
      const evals = await db.supplierEvaluation.findMany({ where: { tenantId: t.id, status: "PENDING", remindedAt: null, deadline: due }, select: { id: true } });
      if (evals.length) {
        await db.supplierEvaluation.updateMany({ where: { id: { in: evals.map((e) => e.id) } }, data: mark });
        await emailEvaluators(t.id, evals.map((e) => e.id), "reminder");
        sent += evals.length;
      }
      for (const a of await db.improvementAction.findMany({ where: { tenantId: t.id, doneAt: null, remindedAt: null, dueDate: due }, select: { id: true } })) {
        await db.improvementAction.update({ where: { id: a.id }, data: mark });
        await emailAction(a.id, "reminder");
        sent++;
      }
      for (const r of await db.questionnaireRequest.findMany({ where: { tenantId: t.id, submittedAt: null, remindedAt: null, deadline: due }, select: { id: true } })) {
        await db.questionnaireRequest.update({ where: { id: r.id }, data: mark });
        await emailQuestionnaire(r.id, "reminder");
        sent++;
      }
    }
    if (t.auditReminderDays > 0) {
      const list = (await db.supplier.findMany({ where: { tenantId: t.id, status: { not: "ARCHIVED" }, plannedAuditDate: { lte: new Date(now.getTime() + t.auditReminderDays * DAY) } }, orderBy: { plannedAuditDate: "asc" }, select: { id: true, name: true, plannedAuditDate: true, auditRemindedFor: true } }))
        .filter((s) => s.auditRemindedFor?.getTime() !== s.plannedAuditDate!.getTime());
      if (list.length) {
        await db.$transaction(list.map((s) => db.supplier.update({ where: { id: s.id }, data: { auditRemindedFor: s.plannedAuditDate } })));
        const buyers = await db.user.findMany({ where: { tenantId: t.id, isActive: true, memberships: { some: { role: { permissions: { has: "supplier.manage" } } } } }, select: { name: true, email: true } });
        for (const b of buyers) {
          await sendMail({
            to: b.email, subject: `Supplier audits coming up: ${plural(list.length, "supplier")}`,
            lines: [hello(b.name), "These supplier audits are planned soon or overdue:", list.map((s) => `${s.name}: ${formatDate(s.plannedAuditDate)}${s.plannedAuditDate! < now ? " (overdue)" : ""}`).join("\n"), "After an audit, enter its date. The next one is then planned a year later."],
            button: { label: "Open supplier audits", url: `${APP_URL}/evaluations/audits` }, closing: signed(t.name),
          });
        }
        sent += list.length;
      }
    }
  }
  return { sent };
}
