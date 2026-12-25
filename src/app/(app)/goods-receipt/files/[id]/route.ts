import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { invoiceAccess, invoicesOn, invoiceWhere } from "@/lib/invoices";
import { receivable, receiptsOn } from "@/lib/receipts";

// The delivery note and photos: for everybody who may receive the order, and for the people who check its invoices.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(), { id } = await params;
  if (!user || !receiptsOn(user.tenant)) return new Response("Not allowed", { status: 403 });
  const f = await db.goodsReceiptFile.findFirst({ where: { id, receipt: { tenantId: user.tenantId } }, include: { receipt: { select: { poId: true } } } });
  const allowed = f && ((await db.purchaseOrder.count({ where: { AND: [receivable(user), { id: f.receipt.poId }] } })) > 0
    || (invoicesOn(user) && (await db.invoice.count({ where: { AND: [await invoiceWhere(user, await invoiceAccess(user)), { lines: { some: { poId: f.receipt.poId } } }] } })) > 0));
  return allowed ? fileResponse(f, true) : new Response("Not found", { status: 404 });
}
