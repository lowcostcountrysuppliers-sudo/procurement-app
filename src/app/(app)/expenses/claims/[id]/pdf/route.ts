import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { claimPdf } from "@/lib/expense-pdf";
import { canSeeDoc, expenseAccess, expensesOn } from "@/lib/expenses";
import { fileResponse } from "@/lib/files";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(), { id } = await params;
  if (!user || !expensesOn(user)) return new Response("Not allowed", { status: 403 });
  const c = await db.expenseClaim.findFirst({ where: { id, tenantId: user.tenantId, status: { not: "DRAFT" } } });
  if (!c || !(await canSeeDoc(user, await expenseAccess(user), "EXPENSE", c))) return new Response("Not found", { status: 404 });
  return fileResponse({ data: await claimPdf(id), mime: "application/pdf", fileName: `${c.number}.pdf` });
}
