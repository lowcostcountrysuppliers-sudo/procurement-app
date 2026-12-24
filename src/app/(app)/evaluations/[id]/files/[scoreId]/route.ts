import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { moduleOn } from "@/lib/modules";
import { evaluationWhere, myDepartments, scoreIsMine } from "@/lib/evaluations";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; scoreId: string }> }) {
  const user = await getCurrentUser();
  const { id, scoreId } = await params;
  if (!user || !moduleOn(user.tenant, "evaluations")) return new Response("Not allowed", { status: 403 });
  const s = await db.evaluationScore.findFirst({ where: { id: scoreId, evaluation: { AND: [{ id }, await evaluationWhere(user)] } }, include: { evaluation: { select: { status: true } } } });
  // As on the page: before everyone has finished, only the evaluator sees their own file.
  if (!s?.fileData || !s.fileName) return new Response("Not found", { status: 404 });
  if (s.evaluation.status !== "SUBMITTED" && s.scoredById !== user.id && (s.submittedAt || !scoreIsMine(s, user.id, await myDepartments(user.id)))) return new Response("Not allowed", { status: 403 });
  return fileResponse({ data: s.fileData, mime: s.fileMime ?? "application/octet-stream", fileName: s.fileName });
}
