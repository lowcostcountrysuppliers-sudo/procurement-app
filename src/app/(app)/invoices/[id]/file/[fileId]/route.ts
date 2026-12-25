import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { canSeeInvoices, invoiceAccess, invoiceWhere } from "@/lib/invoices";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const user = await getCurrentUser(), { id, fileId } = await params;
  if (!user || !(await canSeeInvoices(user))) return new Response("Not allowed", { status: 403 });
  const f = await db.invoiceFile.findFirst({ where: { id: fileId, invoiceId: id, invoice: await invoiceWhere(user, await invoiceAccess(user)) } });
  return f ? fileResponse(f, true) : new Response("Not found", { status: 404 });
}
