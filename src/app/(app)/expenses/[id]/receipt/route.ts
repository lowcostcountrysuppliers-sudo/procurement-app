import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeDoc, expenseAccess, expensesOn } from "@/lib/expenses";
import { fileResponse } from "@/lib/files";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(), { id } = await params;
  if (!user || !expensesOn(user)) return new Response("Not allowed", { status: 403 });
  const e = await db.expense.findFirst({ where: { id, tenantId: user.tenantId }, include: { file: true, claim: true } });
  const allowed = e && (e.userId === user.id || (e.claim && (await canSeeDoc(user, await expenseAccess(user), "EXPENSE", e.claim))));
  return allowed && e.file ? fileResponse(e.file, true) : new Response("Not found", { status: 404 });
}
