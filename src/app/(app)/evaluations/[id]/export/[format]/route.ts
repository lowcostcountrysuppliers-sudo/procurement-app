import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { moduleOn } from "@/lib/modules";
import { formatDate } from "@/lib/po";
import { evaluationWhere } from "@/lib/evaluations";
import { evaluationPdf } from "@/lib/evaluation-pdf";
import { XLSX_MIME, toXlsx } from "@/lib/xlsx-write";

// The finished evaluation for internal use, comments included.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; format: string }> }) {
  const user = await getCurrentUser();
  const { id, format } = await params;
  if (!user || !moduleOn(user.tenant, "evaluations")) return new Response("Not allowed", { status: 403 });
  const e = await db.supplierEvaluation.findFirst({
    where: { AND: [{ id, status: "SUBMITTED" }, await evaluationWhere(user)] },
    include: { supplier: true, scores: { orderBy: { sortOrder: "asc" }, omit: { fileData: true } }, actions: { orderBy: { dueDate: "asc" }, include: { owner: { select: { name: true } } } } },
  });
  if (!e) return new Response("Not found", { status: 404 });
  const names = new Map((await db.user.findMany({ where: { id: { in: e.scores.flatMap((s) => s.scoredById ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const rows = e.scores.map((s) => ({ name: s.name, weight: s.weight, score: s.score ?? 0, by: names.get(s.scoredById ?? "") ?? "", comment: s.comment ?? "" }));
  const fileName = `evaluation-${e.supplier.number}-${e.period.replace(" ", "-")}`;
  if (format === "xlsx") {
    const data = await toXlsx(`Evaluation ${e.period}`, [
      ["Criterion", "Weight %", "Score (out of 10)", "Scored by", "Comment"],
      ...rows.map((r) => [r.name, r.weight, r.score, r.by, r.comment]),
      ["Total", 100, Number(e.total), null, null], [],
      ["Supplier", e.supplier.name], ["Period", e.period], ["Submitted", formatDate(e.submittedAt)],
      ...e.actions.map((a) => ["Improvement action", null, null, a.owner.name, `${a.description} (due ${formatDate(a.dueDate)}, ${a.doneAt ? "done" : "open"})`]),
    ], [30, 18, 16, 22, 60]);
    return fileResponse({ data, mime: XLSX_MIME, fileName: `${fileName}.xlsx` });
  }
  if (format === "pdf") {
    const data = await evaluationPdf({
      company: user.tenant.name, supplier: e.supplier.name, period: e.period, submitted: formatDate(e.submittedAt), total: Number(e.total), green: Number(e.greenFrom), amber: Number(e.amberFrom), rows,
      actions: e.actions.map((a) => `${a.description} (${a.owner.name}, due ${formatDate(a.dueDate)}, ${a.doneAt ? "done" : "open"})`),
    });
    return fileResponse({ data, mime: "application/pdf", fileName: `${fileName}.pdf` });
  }
  return new Response("Not found", { status: 404 });
}
