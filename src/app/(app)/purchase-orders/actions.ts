"use server";

import { after } from "next/server";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { shipToOf, usesSalesTax } from "@/lib/tax";
import { requireUser, hasPermission, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { activeDeciders, activeStep, buildChain, cancelOpenTasks, decide, latestRound, startApproval } from "@/lib/approvals";
import { emailApprovers, emailDecision, emailSupplier } from "@/lib/po-mail";
import { catalogOnLines } from "@/lib/catalog";
import { withoutRequestSteps } from "@/lib/requests";
import { goodsChanged } from "@/lib/goods-changed";
import { receiptsOn } from "@/lib/receipts";
import { emailOrdered } from "@/lib/request-mail";
import { headerSchema, lineSchema, lineTotals, nextPoNumber, snapshotLine, toCompanyCurrency } from "@/lib/po";

export type PoFormState = { error?: string };

const go = (id: string, msg: { msg?: string; error?: string } = {}) => {
  const qs = new URLSearchParams(msg as Record<string, string>).toString();
  redirect(`/purchase-orders/${id}${qs ? `?${qs}` : ""}`);
};

// Order lines that already have a goods receipt or an invoice. They stay on the order.
async function linesInUse(poId: string) {
  const [got, billed] = await Promise.all([
    db.goodsReceiptLine.findMany({ where: { receipt: { poId, cancelledAt: null } }, select: { poLineNo: true } }),
    db.invoiceLine.findMany({ where: { poId, invoice: { status: { not: "CANCELLED" } } }, select: { poLineNo: true } }),
  ]);
  return new Set([...got, ...billed].map((l) => l.poLineNo).filter((n): n is number => n !== null));
}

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
  const [supplier, currency, term, tc, taxCodes, cats, glAccounts, costCentres] = await Promise.all([
    db.supplier.findFirst({ where: { id: h.supplierId, tenantId: t } }),
    db.currency.findUnique({ where: { code: h.currencyCode } }),
    h.paymentTermId ? db.paymentTerm.findFirst({ where: { id: h.paymentTermId, tenantId: t } }) : null,
    h.termsTemplateId ? db.termsTemplate.findFirst({ where: { id: h.termsTemplateId, tenantId: t, companyId: h.companyId } }) : null,
    db.taxCode.findMany({ where: { companyId: h.companyId } }),
    db.category.findMany({ where: { tenantId: t }, select: { id: true } }),
    db.glAccount.findMany({ where: { companyId: h.companyId }, select: { id: true } }),
    db.costCentre.findMany({ where: { companyId: h.companyId }, select: { id: true } }),
  ]);
  if (!supplier) return { error: "Choose a supplier from the list." };
  if (supplier.status === "BLOCKED" || supplier.status === "ARCHIVED") return { error: `${supplier.name} is ${supplier.status.toLowerCase()} and cannot receive POs.` };
  if (!currency) return { error: "Choose a currency from the list." };
  if (h.paymentTermId && !term) return { error: "Choose payment terms from the list." };
  if (h.departmentId && !(await db.department.count({ where: { id: h.departmentId, companyId: h.companyId } }))) return { error: "Choose a department from the list." };
  if (h.termsTemplateId && !tc) return { error: "Choose T&C from the list." };
  if (h.termsTemplateId) h.termsText = null; // template text is copied when the PO is sent
  if (!h.termsTemplateId && h.termsText && formData.get("saveTermsAsTemplate") === "on" && hasPermission(user, "admin.settings", h.companyId)) {
    const name = String(formData.get("newTemplateName") ?? "").trim().slice(0, 100) || "Purchase terms";
    const created = await db.termsTemplate.create({ data: { tenantId: t, companyId: h.companyId, name, body: h.termsText } });
    h.termsTemplateId = created.id;
    h.termsText = null;
  }
  const taxById = new Map(taxCodes.map((x) => [x.id, x]));
  const catIds = new Set(cats.map((c) => c.id)), glIds = new Set(glAccounts.map((c) => c.id)), ccIds = new Set(costCentres.map((c) => c.id));
  for (const l of parsedLines) {
    if (l.taxCodeId && !taxById.has(l.taxCodeId)) return { error: "A line has an unknown tax code." };
    if (l.categoryId && !catIds.has(l.categoryId)) return { error: "A line has an unknown category." };
    if (l.glAccountId && !glIds.has(l.glAccountId)) return { error: "A line has an unknown GL account." };
    if (l.costCentreId && !ccIds.has(l.costCentreId)) return { error: "A line has an unknown cost centre." };
  }
  // USA: the address gives the text on the order and the sales tax of its lines.
  const company = await db.company.findUniqueOrThrow({ where: { id: h.companyId }, select: { countryCode: true } });
  const place = h.deliveryAddressId && usesSalesTax(company.countryCode) ? await db.deliveryAddress.findFirst({ where: { id: h.deliveryAddressId, companyId: h.companyId } }) : null;
  h.deliveryAddressId = place?.id ?? null;
  if (place) h.shipTo = shipToOf(place);
  const linked = await catalogOnLines(t, h.companyId, h.supplierId, h.currencyCode, parsedLines);
  const totals = lineTotals(linked.map((l) => ({ ...l, taxRate: l.taxCodeId && taxById.get(l.taxCodeId)!.kind !== "REVERSE_CHARGE" ? Number(taxById.get(l.taxCodeId)!.ratePercent) : l.taxCodeId ? 0 : Number(place?.taxRate ?? 0) })));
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
    const inUse = await linesInUse(id), gone = [...inUse].filter((n) => !used.has(n)).sort((a, b) => a - b);
    if (gone.length) return { error: `Line ${gone.join(", ")} cannot be removed: goods arrived or an invoice came for it. If the rest will not come, use "Nothing more will come" on the order.` };
    if (inUse.size && (po.supplierId !== h.supplierId || po.currencyCode !== h.currencyCode)) return { error: "The supplier and the currency cannot be changed any more: goods arrived or an invoice came for this PO." };
    // Lines are written again on every save, so delivery dates already entered are carried over.
    const delivered = new Map((await db.purchaseOrderLine.findMany({ where: { poId: id, deliveredOn: { not: null } }, select: { lineNo: true, deliveredOn: true } })).map((l) => [l.lineNo, l.deliveredOn]));
    await db.$transaction([
      db.purchaseOrderLine.deleteMany({ where: { poId: id } }),
      db.purchaseOrder.update({ where: { id }, data: { ...data, status: "DRAFT", rejectedReason: null, lines: { create: lineRows.map((l) => ({ ...l, deliveredOn: delivered.get(l.lineNo) ?? null })) } } }),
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
      if (company.glRequired || company.costCentreRequired) {
        const open = await db.purchaseOrderLine.findFirst({
          where: { poId: id, OR: [...(company.glRequired ? [{ glAccountId: null }] : []), ...(company.costCentreRequired ? [{ costCentreId: null }] : [])] }, orderBy: { lineNo: "asc" },
        });
        if (open) return fail(`Line ${open.lineNo} needs a ${company.glRequired && !open.glAccountId ? "GL account" : "cost centre"}. Click Edit to add it, then submit again.`);
      }
      const amount = await toCompanyCurrency(Number(po.netTotal), po.currencyCode, company.currencyCode);
      if (amount !== null && amount <= Number(company.poApprovalLimit)) {
        await db.purchaseOrder.update({ where: { id }, data: { status: "APPROVED", submittedAt: new Date(), approvedAt: new Date(), autoApproved: true, approvedById: null } });
        await log("auto_approved", { limit: Number(company.poApprovalLimit) });
        return done("Approved automatically (below the no-approval limit). You can now send it to the supplier.");
      }
      const lines = await db.purchaseOrderLine.findMany({ where: { poId: id }, select: { categoryId: true } });
      const rules = await buildChain({
        companyId: po.companyId, docType: "PURCHASE_ORDER", amount, departmentId: po.departmentId,
        categoryIds: lines.map((l) => l.categoryId).filter((c): c is string => !!c),
      });
      const { chain, approvedBy, number, raised } = await withoutRequestSteps(po, rules);
      if (!chain.length && approvedBy) {
        await db.purchaseOrder.update({ where: { id }, data: { status: "APPROVED", submittedAt: new Date(), approvedAt: new Date(), autoApproved: false, approvedById: approvedBy.id } });
        await log("approved_by_request", { request: number });
        return done(`Approved: ${approvedBy.name} already approved request ${number}, so no second approval is needed. You can now send it to the supplier.`);
      }
      await db.$transaction(async (tx) => {
        await startApproval(tx, { tenantId: po.tenantId, companyId: po.companyId, docType: "PURCHASE_ORDER", docId: id }, chain);
        await tx.purchaseOrder.update({ where: { id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date(), autoApproved: false, approvedById: null, approvedAt: null } });
      });
      await log("submitted", { approvers: chain.map((c) => c.label) });
      after(() => emailApprovers(id));
      const why = raised ? ` The amount is higher than in the approved request ${number}, so it needs a new approval.` : approvedBy && chain.length < rules.length ? ` ${approvedBy.name} already approved request ${number} and is not asked again.` : "";
      return done(amount === null
        ? `Sent for approval (no exchange rate for ${po.currencyCode} → ${company.currencyCode}, so all amount tiers apply).${why}`
        : `Sent for approval: ${[...new Set(chain.map((c) => c.label))].join(" → ")}.${why}`);
    }
    case "remind_approvers": {
      if (!can("po.manage") || po.status !== "PENDING_APPROVAL") return fail("Not waiting for approval.");
      const { users } = await activeDeciders("PURCHASE_ORDER", id, po.createdById);
      if (!users.length) return fail("Nobody can approve this step yet. Give a user this role in Settings → Users.");
      after(() => emailApprovers(id));
      await log("approvers_reminded", { to: users.map((u) => u.email) });
      return done(`Reminder emailed to ${users.map((u) => u.name).join(", ")}.`);
    }
    case "approve":
    case "reject": {
      if (po.status !== "PENDING_APPROVAL") return fail("This PO is not waiting for approval.");
      const comment = String(formData.get("reason") ?? "").trim().slice(0, 500) || null;
      if (op === "reject" && !comment) return fail("Please give a reason for rejecting.");
      const r = await decide(user, "PURCHASE_ORDER", id, po.createdById, op === "approve", comment);
      if ("error" in r) return fail(r.error ?? "Not allowed.");
      if (r.outcome === "REJECTED") {
        await db.purchaseOrder.update({ where: { id }, data: { status: "REJECTED", rejectedReason: comment } });
        await log("rejected", { reason: comment, step: r.label });
        after(() => emailDecision(id, false, user.name, comment));
        return done("Rejected. The buyer can edit and submit it again.");
      }
      await log("approved", { step: r.label });
      if (r.outcome === "WAITING") {
        // Only email when the PO moves to a new step; in an "all must approve" step the others already have it.
        const next = activeStep(await latestRound("PURCHASE_ORDER", id));
        if (next[0] && next[0].stepNo !== r.stepNo) after(() => emailApprovers(id));
        return done("Your approval is recorded. The PO moves on to the next approver.");
      }
      await db.purchaseOrder.update({ where: { id }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: user.id } });
      after(() => emailDecision(id, true, user.name, null));
      return done("Approved. All approvals are complete.");
    }
    case "send":
    case "mark_sent": {
      if (!can("po.manage")) return fail("You cannot send POs.");
      if (po.status !== "APPROVED") return fail("Only approved POs can be sent.");
      const full = await db.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { lineNo: "asc" } }, supplier: true } });
      // Template terms are copied onto the PO as sent; one-off terms are already on it; otherwise no T&C.
      const tc = full.termsTemplateId ? await db.termsTemplate.findFirst({ where: { id: full.termsTemplateId, tenantId: user.tenantId } }) : null;
      await db.$transaction([
        db.purchaseOrder.update({
          where: { id },
          data: { status: "SENT", sentAt: new Date(), ackToken: randomBytes(24).toString("base64url"), termsText: tc ? tc.body : full.termsText },
        }),
        db.purchaseOrderRevision.upsert({
          where: { poId_version: { poId: id, version: po.version } },
          create: { poId: id, version: po.version, snapshot: full.lines.map(snapshotLine) },
          update: { snapshot: full.lines.map(snapshotLine), sentAt: new Date() },
        }),
      ]);
      if (op === "mark_sent") {
        await log("sent", { by: "buyer's own email" });
        after(() => emailOrdered(id));
        await goodsChanged(id);
        return done("Marked as sent. No email was sent from the app. Use the link or Print / PDF below to send it yourself. Delivery reminders will still go out.");
      }
      const emailedTo = await emailSupplier(id, { name: user.name, email: user.email });
      await log("sent", emailedTo ? { emailedTo } : {});
      after(() => emailOrdered(id));
      await goodsChanged(id);
      return done(emailedTo
        ? `Sent. We emailed the order link to ${emailedTo}${emailedTo.toLowerCase() === user.email.toLowerCase() ? "" : ", with a copy to you"}.`
        : "Marked as sent. We could not email it (no supplier email address, or email is not set up), so send the supplier the link below.");
    }
    case "record_ack": {
      if (!can("po.manage")) return fail("You cannot update POs.");
      if (po.status !== "SENT") return fail("Only sent POs can be acknowledged.");
      await db.purchaseOrder.update({ where: { id }, data: { status: "ACKNOWLEDGED", ackAt: new Date(), ackByName: `Recorded by ${user.name}`, ackNote: String(formData.get("note") ?? "").trim().slice(0, 1000) || null } });
      await log("acknowledged", { by: "buyer" });
      return done("Supplier acknowledgement recorded.");
    }
    case "deliver": {
      if (!can("po.manage")) return fail("You cannot update POs.");
      if (receiptsOn(user.tenant)) return fail("Please enter the delivery under Goods receipt.");
      if (!["SENT", "ACKNOWLEDGED", "CLOSED"].includes(po.status)) return fail("Delivery dates can be entered after the PO is sent.");
      const lines = await db.purchaseOrderLine.findMany({ where: { poId: id }, select: { id: true, lineNo: true, deliveredOn: true } });
      const all = String(formData.get("all") ?? "");
      const changes: { id: string; lineNo: number; deliveredOn: Date | null }[] = [];
      for (const l of lines) {
        const v = String(formData.get(`d_${l.id}`) ?? "") || all;
        const date = v ? new Date(v) : null;
        if (date && (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 86_400_000 || date.getUTCFullYear() < 2000)) return fail(`Line ${l.lineNo}: the delivery date cannot be in the future.`);
        if ((date?.getTime() ?? 0) !== (l.deliveredOn?.getTime() ?? 0)) changes.push({ id: l.id, lineNo: l.lineNo, deliveredOn: date });
      }
      if (!changes.length) return done("Nothing changed.");
      await db.$transaction(changes.map((c) => db.purchaseOrderLine.update({ where: { id: c.id }, data: { deliveredOn: c.deliveredOn } })));
      await log("delivery_dates", { lines: changes.map((c) => c.lineNo) });
      return done(`Delivery dates saved for ${changes.length} line${changes.length === 1 ? "" : "s"}.`);
    }
    // The supplier will not deliver the rest: only what arrived is paid. Can be undone while the order is open.
    case "no_more":
    case "more_comes": {
      if (!can("po.manage")) return fail("You cannot update POs.");
      if (!po.sentAt || ["CLOSED", "CANCELLED"].includes(po.status)) return fail("This is only possible for an order that was sent and is not closed.");
      await db.purchaseOrder.update({ where: { id }, data: { noMoreAt: op === "no_more" ? new Date() : null } });
      await log(op === "no_more" ? "nothing_more_will_come" : "more_will_come");
      await goodsChanged(id);
      return done(op === "no_more" ? "Saved. Nothing more is expected for this order." : "Saved. The order is waiting for the rest again.");
    }
    case "revise": {
      if (!can("po.manage")) return fail("You cannot revise POs.");
      if (!["SENT", "ACKNOWLEDGED", "APPROVED", "PENDING_APPROVAL"].includes(po.status)) return fail("This PO cannot be revised now.");
      const wasSent = po.status === "SENT" || po.status === "ACKNOWLEDGED";
      await db.purchaseOrder.update({
        where: { id },
        data: {
          status: "DRAFT", version: wasSent ? po.version + 1 : po.version, approvedAt: null, approvedById: null, autoApproved: false,
          submittedAt: null, ackToken: null, ackAt: null, ackByName: null, ackNote: null,
        },
      });
      await cancelOpenTasks("PURCHASE_ORDER", id);
      await log("revised");
      return done(wasSent ? `Version ${po.version + 1} created as a draft. Changed lines will be marked when you send it.` : "Back to draft.");
    }
    case "close":
    case "cancel": {
      if (!can("po.manage")) return fail("You cannot change POs.");
      if (op === "close" && !["SENT", "ACKNOWLEDGED"].includes(po.status)) return fail("Only sent POs can be closed.");
      if (op === "cancel" && ["CLOSED", "CANCELLED"].includes(po.status)) return fail("This PO is already finished.");
      if (op === "cancel" && (await linesInUse(id)).size) return fail("Goods arrived or an invoice came for this PO, so it cannot be cancelled. Use \"Nothing more will come\" or close it.");
      await db.purchaseOrder.update({ where: { id }, data: op === "close" ? { status: "CLOSED", closedAt: new Date(), closedAuto: false } : { status: "CANCELLED", ackToken: null } });
      await cancelOpenTasks("PURCHASE_ORDER", id);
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
