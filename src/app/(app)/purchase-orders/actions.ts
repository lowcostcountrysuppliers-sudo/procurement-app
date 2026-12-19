"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, hasPermission, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { headerSchema, lineSchema, lineTotals, nextPoNumber, snapshotLine, toCompanyCurrency } from "@/lib/po";

export type PoFormState = { error?: string };

const go = (id: string, msg: { msg?: string; error?: string } = {}) => {
  const qs = new URLSearchParams(msg as Record<string, string>).toString();
  redirect(`/purchase-orders/${id}${qs ? `?${qs}` : ""}`);
};

async function loadPo(user: CurrentUser, id: string) {
  const po = await db.purchaseOrder.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!po || !user.memberships.some((m) => m.companyId === po.companyId)) return null;
  return po;
}

export async function savePo(_prev: PoFormState, formData: FormData): Promise<PoFormState> {
  const user = await requireUser();
  const raw = Object.fromEntries([...formData.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)]));
  const header = headerSchema.safeParse(raw);
  if (!header.success) return { error: header.error.issues[0].message };
  const h = header.data;
  if (!hasPermission(user, "po.manage", h.companyId)) return { error: "You do not have permission to create purchase orders for this company." };

  let rawLines: unknown[] = [];
  try { rawLines = JSON.parse(raw.lines || "[]"); } catch { return { error: "Lines could not be read." }; }
  if (!rawLines.length) return { error: "Add at least one line." };
  if (rawLines.length > 500) return { error: "A PO can have at most 500 lines." };
  const parsedLines = [];
  for (const [i, l] of rawLines.entries()) {
    const r = lineSchema.safeParse(l);
    if (!r.success) return { error: `Line ${i + 1}: ${r.error.issues[0].message}` };
    parsedLines.push(r.data);
  }

  // Everything referenced must belong to this customer.
  const t = user.tenantId;
  const [supplier, currency, term, tc, taxCodes, cats] = await Promise.all([
    db.supplier.findFirst({ where: { id: h.supplierId, tenantId: t } }),
    db.currency.findUnique({ where: { code: h.currencyCode } }),
    h.paymentTermId ? db.paymentTerm.findFirst({ where: { id: h.paymentTermId, tenantId: t } }) : null,
    h.termsTemplateId ? db.termsTemplate.findFirst({ where: { id: h.termsTemplateId, tenantId: t, companyId: h.companyId } }) : null,
    db.taxCode.findMany({ where: { companyId: h.companyId } }),
    db.category.findMany({ where: { tenantId: t }, select: { id: true } }),
  ]);
  if (!supplier) return { error: "Choose a supplier from the list." };
  if (supplier.status === "BLOCKED" || supplier.status === "ARCHIVED") return { error: `${supplier.name} is ${supplier.status.toLowerCase()} and cannot receive POs.` };
  if (!currency) return { error: "Choose a currency from the list." };
  if (h.paymentTermId && !term) return { error: "Choose payment terms from the list." };
  if (h.termsTemplateId && !tc) return { error: "Choose T&C from the list." };
  const taxById = new Map(taxCodes.map((x) => [x.id, x]));
  const catIds = new Set(cats.map((c) => c.id));
  for (const l of parsedLines) {
    if (l.taxCodeId && !taxById.has(l.taxCodeId)) return { error: "A line has an unknown tax code." };
    if (l.categoryId && !catIds.has(l.categoryId)) return { error: "A line has an unknown category." };
  }
  const totals = lineTotals(parsedLines.map((l) => ({ ...l, taxRate: l.taxCodeId ? Number(taxById.get(l.taxCodeId)!.ratePercent) : 0 })));
  const data = { ...h, netTotal: totals.net, taxTotal: totals.tax, grossTotal: totals.gross };
  const id = raw.id;

  // Existing lines keep their number; new lines continue after the highest number ever used on this PO,
  // so a deleted line's number is never reused (that keeps the A/C/D change marks right).
  let highest = 0;
  if (id) {
    const [maxLine, revs] = await Promise.all([
      db.purchaseOrderLine.aggregate({ where: { poId: id }, _max: { lineNo: true } }),
      db.purchaseOrderRevision.findMany({ where: { poId: id }, select: { snapshot: true } }),
    ]);
    highest = Math.max(maxLine._max.lineNo ?? 0, ...revs.flatMap((r) => (r.snapshot as { lineNo: number }[]).map((l) => l.lineNo)));
  }
  const used = new Set<number>();
  const lineRows = totals.lines.map(({ lineNo, ...l }) => {
    let no = id && typeof lineNo === "number" && !used.has(lineNo) ? lineNo : 0;
    if (!no) no = (highest = Math.max(highest, ...used) + 10);
    used.add(no);
    return { ...l, lineNo: no };
  }).sort((a, b) => a.lineNo - b.lineNo);

  if (id) {
    const po = await loadPo(user, id);
    if (!po) return { error: "Purchase order not found." };
    if (po.status !== "DRAFT" && po.status !== "REJECTED") return { error: "Only draft or rejected POs can be edited. Create a revision first." };
    if (po.companyId !== h.companyId) return { error: "The company of an existing PO cannot be changed." };
    await db.$transaction([
      db.purchaseOrderLine.deleteMany({ where: { poId: id } }),
      db.purchaseOrder.update({ where: { id }, data: { ...data, status: "DRAFT", rejectedReason: null, lines: { create: lineRows } } }),
    ]);
    await audit({ tenantId: t, userId: user.id, action: "po.updated", entityType: "PurchaseOrder", entityId: id, details: { number: po.number, net: totals.net } });
    revalidatePath("/purchase-orders");
    go(id, { msg: "Saved." });
  }
  const created = await db.$transaction(async (tx) => {
    const number = await nextPoNumber(tx, h.companyId);
    return tx.purchaseOrder.create({
      data: { ...data, tenantId: t, number, buyerId: user.id, createdById: user.id, lines: { create: lineRows } },
    });
  });
  await audit({ tenantId: t, userId: user.id, action: "po.created", entityType: "PurchaseOrder", entityId: created.id, details: { number: created.number, net: totals.net } });
  revalidatePath("/purchase-orders");
  go(created.id, { msg: `${created.number} created as a draft.` });
  return {};
}

// Status changes: one action with an "op" field.
export async function poAction(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const op = String(formData.get("op") ?? "");
  const po = await loadPo(user, id);
  if (!po) redirect("/purchase-orders");
  const can = (perm: string) => hasPermission(user, perm, po.companyId);
  const log = (action: string, details: Record<string, unknown> = {}) =>
    audit({ tenantId: user.tenantId, userId: user.id, action: `po.${action}`, entityType: "PurchaseOrder", entityId: id, details: { number: po.number, version: po.version, ...details } as never });
  const done = (msg: string) => { revalidatePath("/purchase-orders"); revalidatePath("/dashboard"); go(id, { msg }); };
  const fail = (error: string) => go(id, { error });

  switch (op) {
    case "submit": {
      if (!can("po.manage")) return fail("You cannot submit POs.");
      if (po.status !== "DRAFT") return fail("Only drafts can be submitted.");
      const company = await db.company.findUniqueOrThrow({ where: { id: po.companyId } });
      const inCompanyCurrency = await toCompanyCurrency(Number(po.netTotal), po.currencyCode, company.currencyCode);
      const needsApproval = inCompanyCurrency === null || inCompanyCurrency > Number(company.poApprovalLimit);
      await db.purchaseOrder.update({
        where: { id },
        data: needsApproval
          ? { status: "PENDING_APPROVAL", submittedAt: new Date() }
          : { status: "APPROVED", submittedAt: new Date(), approvedAt: new Date(), autoApproved: true, approvedById: null },
      });
      await log(needsApproval ? "submitted" : "auto_approved", { limit: Number(company.poApprovalLimit) });
      return done(needsApproval
        ? inCompanyCurrency === null
          ? `Sent for approval (no exchange rate for ${po.currencyCode} → ${company.currencyCode}, so the limit could not be checked).`
          : `Sent for approval: the net amount is above the ${company.currencyCode} ${company.poApprovalLimit} limit.`
        : "Approved automatically (below the no-approval limit). You can now send it to the supplier.");
    }
    case "approve":
    case "reject": {
      if (!can("approval.decide")) return fail("You cannot approve POs.");
      if (po.status !== "PENDING_APPROVAL") return fail("This PO is not waiting for approval.");
      if (po.createdById === user.id) {
        // Self-approval only when nobody else in the company can approve.
        const others = await db.membership.count({
          where: { companyId: po.companyId, userId: { not: user.id }, role: { permissions: { has: "approval.decide" } }, user: { isActive: true } },
        });
        if (others) return fail("You created this PO, so another approver must decide.");
      }
      if (op === "approve") {
        await db.purchaseOrder.update({ where: { id }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: user.id, autoApproved: false } });
        await log("approved");
        return done("Approved.");
      }
      const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
      if (!reason) return fail("Please give a reason for rejecting.");
      await db.purchaseOrder.update({ where: { id }, data: { status: "REJECTED", rejectedReason: reason } });
      await log("rejected", { reason });
      return done("Rejected. The buyer can edit and submit it again.");
    }
    case "send": {
      if (!can("po.manage")) return fail("You cannot send POs.");
      if (po.status !== "APPROVED") return fail("Only approved POs can be sent.");
      const full = await db.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { lineNo: "asc" } }, supplier: true } });
      const tcId = full.termsTemplateId ?? full.supplier.termsTemplateId;
      const tc = tcId
        ? await db.termsTemplate.findFirst({ where: { id: tcId, tenantId: user.tenantId } })
        : await db.termsTemplate.findFirst({ where: { companyId: po.companyId, isDefault: true, isActive: true } });
      await db.$transaction([
        db.purchaseOrder.update({
          where: { id },
          data: { status: "SENT", sentAt: new Date(), ackToken: randomBytes(24).toString("base64url"), termsText: tc?.body ?? null, termsTemplateId: tc?.id ?? null },
        }),
        db.purchaseOrderRevision.upsert({
          where: { poId_version: { poId: id, version: po.version } },
          create: { poId: id, version: po.version, snapshot: full.lines.map(snapshotLine) },
          update: { snapshot: full.lines.map(snapshotLine), sentAt: new Date() },
        }),
      ]);
      await log("sent");
      return done("Marked as sent. Email the PDF and the acknowledgement link to the supplier.");
    }
    case "record_ack": {
      if (!can("po.manage")) return fail("You cannot update POs.");
      if (po.status !== "SENT") return fail("Only sent POs can be acknowledged.");
      await db.purchaseOrder.update({ where: { id }, data: { status: "ACKNOWLEDGED", ackAt: new Date(), ackByName: `Recorded by ${user.name}`, ackNote: String(formData.get("note") ?? "").trim().slice(0, 1000) || null } });
      await log("acknowledged", { by: "buyer" });
      return done("Supplier acknowledgement recorded.");
    }
    case "revise": {
      if (!can("po.manage")) return fail("You cannot revise POs.");
      if (!["SENT", "ACKNOWLEDGED", "APPROVED"].includes(po.status)) return fail("This PO cannot be revised now.");
      const wasSent = po.status !== "APPROVED";
      await db.purchaseOrder.update({
        where: { id },
        data: {
          status: "DRAFT", version: wasSent ? po.version + 1 : po.version, approvedAt: null, approvedById: null, autoApproved: false,
          submittedAt: null, ackToken: null, ackAt: null, ackByName: null, ackNote: null,
        },
      });
      await log("revised");
      return done(wasSent ? `Version ${po.version + 1} created as a draft. Changed lines will be marked when you send it.` : "Back to draft.");
    }
    case "close":
    case "cancel": {
      if (!can("po.manage")) return fail("You cannot change POs.");
      if (op === "close" && !["SENT", "ACKNOWLEDGED"].includes(po.status)) return fail("Only sent POs can be closed.");
      if (op === "cancel" && ["CLOSED", "CANCELLED"].includes(po.status)) return fail("This PO is already finished.");
      await db.purchaseOrder.update({ where: { id }, data: op === "close" ? { status: "CLOSED", closedAt: new Date() } : { status: "CANCELLED", ackToken: null } });
      await log(op === "close" ? "closed" : "cancelled");
      return done(op === "close" ? "Closed." : "Cancelled.");
    }
    case "upload": {
      if (!can("po.manage")) return fail("You cannot add attachments.");
      const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
      if (!files.length) return fail("Choose a file.");
      for (const f of files) if (f.size > 10 * 1024 * 1024) return fail(`${f.name} is larger than 10 MB.`);
      await db.poAttachment.createMany({
        data: await Promise.all(files.map(async (f) => ({
          poId: id, fileName: f.name.slice(0, 200), mime: f.type || "application/octet-stream", size: f.size,
          data: new Uint8Array(await f.arrayBuffer()), uploadedById: user.id,
        }))),
      });
      await log("attachment_added", { files: files.map((f) => f.name) });
      return done(`${files.length} file(s) attached.`);
    }
    case "remove_attachment": {
      if (!can("po.manage")) return fail("You cannot remove attachments.");
      const attId = String(formData.get("attId") ?? "");
      const { count } = await db.poAttachment.deleteMany({ where: { id: attId, poId: id } });
      if (count) await log("attachment_removed");
      return done("Attachment removed.");
    }
  }
  return fail("Unknown action.");
}
