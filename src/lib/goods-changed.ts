import "server-only";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { tell } from "@/lib/invoice-mail";
import { openInvoicesOf, recheck } from "@/lib/invoices";
import { closeIfDone, syncDelivered } from "@/lib/receipts";

// Goods arrived, a receipt was taken back or the order changed: the open invoices of the order are compared again.
export async function goodsChanged(poId: string, ready = false) {
  await syncDelivered(poId);
  for (const id of await openInvoicesOf([poId], ready)) { const moved = await recheck(id, { ready }); after(() => tell(id, moved)); }
  await closeIfDone(poId);
  for (const p of ["/goods-receipt", "/purchase-orders", "/invoices", "/dashboard"]) revalidatePath(p);
}
