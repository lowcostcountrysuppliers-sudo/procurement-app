"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { goodsChanged } from "@/lib/goods-changed";
import { emailDamaged } from "@/lib/invoice-mail";
import { invoiceSettings } from "@/lib/invoices";
import { receiptFile } from "@/lib/receipt-file";
import { canReceivePo, isAdminOf, reopenIfAuto } from "@/lib/receipts";
import type { Prisma } from "@/generated/prisma/client";

const number = (v: FormDataEntryValue | null) => { const n = Number(String(v ?? "").trim() || 0); return Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : NaN; };

export async function saveReceipt(fd: FormData): Promise<{ error: string }> {
  const user = await requireUser(), poId = String(fd.get("poId") ?? "");
  if (!(await canReceivePo(user, poId))) return { error: "You cannot receive this order." };
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { lines: { orderBy: { lineNo: "asc" } } } });
  if (!po.sentAt || po.status === "CANCELLED") return { error: `${po.number} was not sent to the supplier, so nothing can arrive.` };
  const on = new Date(`${String(fd.get("receivedOn") ?? "")}T00:00:00Z`);
  if (Number.isNaN(on.getTime()) || on.getTime() > Date.now() + 86_400_000 || on.getUTCFullYear() < 2000) return { error: "Enter the day it arrived. It cannot be in the future." };
  const lines: Prisma.GoodsReceiptLineCreateWithoutReceiptInput[] = [], files: { f: File; poLineNo: number | null }[] = [];
  for (const l of po.lines) {
    const quantity = number(fd.get(`q_${l.lineNo}`)), damaged = number(fd.get(`d_${l.lineNo}`)), reason = String(fd.get(`r_${l.lineNo}`) ?? "").trim().slice(0, 300) || null;
    if (Number.isNaN(quantity) || Number.isNaN(damaged) || quantity < 0 || damaged < 0) return { error: `${l.description}: please enter a number.` };
    if (!quantity && !damaged) continue;
    if (damaged > quantity) return { error: `${l.description}: more damaged (${damaged}) than arrived (${quantity}).` };
    if (quantity > Number(l.quantity) * 10 + 1000) return { error: `${l.description}: ${quantity} ${l.uom} is far more than ordered. Is it a typing mistake?` };
    if (damaged && !reason) return { error: `${l.description}: say what is wrong with the damaged goods.` };
    lines.push({ poLineNo: l.lineNo, itemNo: l.itemNo ?? l.supplierPartNo, description: l.description, uom: l.uom, quantity, damaged, reason: damaged ? reason : null });
    if (damaged) for (const f of fd.getAll(`p_${l.lineNo}`)) if (f instanceof File && f.size) files.push({ f, poLineNo: l.lineNo });
  }
  if (!lines.length) return { error: "Enter what arrived, or click \"Everything arrived in full\"." };
  for (const f of fd.getAll("note")) if (f instanceof File && f.size) files.push({ f, poLineNo: null });
  if (files.length > 20) return { error: "You can add up to 20 files." };
  const stored: Prisma.GoodsReceiptFileCreateWithoutReceiptInput[] = [];
  for (const { f, poLineNo } of files) {
    const r = await receiptFile(f);
    if ("error" in r) return { error: r.error! };
    stored.push({ poLineNo, fileName: r.fileName, mime: r.mime, size: r.size, data: r.data });
  }
  await invoiceSettings(po.companyId);
  const receipt = await db.$transaction(async (tx) => {
    const s = await tx.invoiceSettings.update({ where: { companyId: po.companyId }, data: { nextReceiptNumber: { increment: 1 } } });
    return tx.goodsReceipt.create({ data: {
      tenantId: po.tenantId, companyId: po.companyId, poId, number: `GR-${String(s.nextReceiptNumber - 1).padStart(6, "0")}`, receivedOn: on, deliveryNoteNo: String(fd.get("deliveryNoteNo") ?? "").trim().slice(0, 60) || null, createdById: user.id,
      lines: { create: lines }, files: { create: stored },
    } });
  }, { timeout: 30_000 });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "receipt.saved", entityType: "GoodsReceipt", entityId: receipt.id, details: { number: receipt.number, po: po.number } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "po.goods_received", entityType: "PurchaseOrder", entityId: poId, details: { number: po.number, receipt: receipt.number } });
  await goodsChanged(poId);
  after(() => emailDamaged(receipt.id));
  redirect(`/goods-receipt?msg=${encodeURIComponent(`${receipt.number} saved for ${po.number}.`)}`);
}

// Entered by mistake. The receipt stays in the list but no longer counts.
export async function takeBackReceipt(fd: FormData) {
  const user = await requireUser(), id = String(fd.get("id") ?? "");
  const r = await db.goodsReceipt.findFirst({ where: { id, tenantId: user.tenantId }, include: { po: true } });
  if (!r || !(await canReceivePo(user, r.poId))) redirect("/goods-receipt");
  const back = (error: string) => redirect(`/goods-receipt/${id}?error=${encodeURIComponent(error)}`);
  if (r.createdById !== user.id && r.po.buyerId !== user.id && !isAdminOf(user, r.companyId)) return back("Only the person who saved it, the buyer or the company admin can take it back.");
  if (r.cancelledAt) return back("This receipt was already taken back.");
  if (await db.invoice.count({ where: { status: "PAID", kind: "INVOICE", lines: { some: { poId: r.poId } }, checkedAt: { gte: r.createdAt } } })) return back("An invoice for this order was already paid, so the receipt cannot be taken back.");
  await db.goodsReceipt.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: user.id } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "receipt.taken_back", entityType: "GoodsReceipt", entityId: id, details: { number: r.number, po: r.po.number } });
  await reopenIfAuto(r.poId);
  await goodsChanged(r.poId, true);
  redirect(`/goods-receipt/${id}?msg=${encodeURIComponent("Taken back. It no longer counts, and the order is open again.")}`);
}
