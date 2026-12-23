import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { formatDate } from "@/lib/po";
import { canViewEvaluations } from "@/lib/evaluations";
import { XLSX_MIME, toXlsx } from "@/lib/xlsx-write";
import { listQuery } from "../list";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !(await canViewEvaluations(user))) return new Response("Not allowed", { status: 403 });
  const rows = await db.supplierEvaluation.findMany({ ...(await listQuery(user, Object.fromEntries(new URL(req.url).searchParams))), include: { supplier: { select: { name: true, number: true } } }, take: 10_000 });
  const data = await toXlsx("Evaluations", [
    ["Supplier number", "Supplier", "Period", "Deadline", "Score (out of 10)", "Status", "Submitted"],
    ...rows.map((e) => [e.supplier.number, e.supplier.name, e.period, formatDate(e.deadline), e.total == null ? null : Number(e.total), e.status === "SUBMITTED" ? "Submitted" : "Pending", formatDate(e.submittedAt)]),
  ], [16, 36, 12, 12, 16, 12, 12]);
  return fileResponse({ data, mime: XLSX_MIME, fileName: "supplier-evaluations.xlsx" });
}
