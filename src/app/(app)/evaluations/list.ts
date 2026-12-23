import "server-only";
import type { CurrentUser } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { evaluationWhere, myPendingWhere } from "@/lib/evaluations";

export type ListParams = { tab?: string; q?: string; status?: string; period?: string; sort?: string };
export const SORTS: Record<string, Prisma.SupplierEvaluationOrderByWithRelationInput> = {
  supplier: { supplier: { name: "asc" } }, period: { periodTo: "desc" }, deadline: { deadline: "asc" }, score: { total: { sort: "asc", nulls: "last" } }, best: { total: { sort: "desc", nulls: "last" } }, status: { status: "asc" },
};

// One filter for the list and its Excel export.
export async function listQuery(user: CurrentUser, p: ListParams) {
  const and: Prisma.SupplierEvaluationWhereInput[] = [p.tab === "mine" ? await myPendingWhere(user) : await evaluationWhere(user)];
  if (p.q) and.push({ OR: [{ supplier: { name: { contains: p.q, mode: "insensitive" } } }, { supplier: { number: { contains: p.q, mode: "insensitive" } } }, { period: { contains: p.q, mode: "insensitive" } }] });
  if (p.status === "PENDING" || p.status === "SUBMITTED") and.push({ status: p.status });
  if (p.period) and.push({ period: p.period });
  return { where: { AND: and } satisfies Prisma.SupplierEvaluationWhereInput, orderBy: [SORTS[p.sort ?? ""] ?? SORTS.deadline, { supplier: { name: "asc" } }] satisfies Prisma.SupplierEvaluationOrderByWithRelationInput[] };
}
