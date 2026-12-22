"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { buildChain, cancelOpenTasks, decide, startApproval } from "@/lib/approvals";
import { canManageContracts, contractSchema, fillTemplate, nextContractNumber } from "@/lib/contracts";
import { addVersion, checkContractFile } from "@/lib/contract-versions";
import { emailContractApprovers, emailContractDecision, emailShareLink } from "@/lib/contract-mail";
import { toCompanyCurrency, formatDate, formatMoney } from "@/lib/po";

export type ContractFormState = { error?: string; values?: Record<string, string> };

const FIELDS = ["id", "companyId", "name", "typeId", "supplierId", "categoryId", "ownerId", "businessOwnerId", "departmentId", "parentId", "internalRef", "description", "currencyCode", "totalValue", "annualValue", "startDate", "endDate", "noticeDays", "templateId"];
const EDITABLE = ["DRAFT", "REJECTED", "NEGOTIATION", "APPROVED", "ACTIVE"];

export async function saveContract(_prev: ContractFormState, fd: FormData): Promise<ContractFormState> {
  const user = await requireUser();
  const values: Record<string, string> = Object.fromEntries(FIELDS.map((k) => [k, String(fd.get(k) ?? "")]));
  values.evergreen = String(fd.get("evergreen") === "on");
  values.autoRenew = String(fd.get("autoRenew") === "on");
  const fail = (error: string) => ({ error, values });
  const parsed = contractSchema.safeParse({ ...values, evergreen: values.evergreen === "true", autoRenew: values.autoRenew === "true" });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const d = parsed.data;
  if (!canManageContracts(user, d.companyId)) return fail("You cannot manage contracts for this company.");
  const t = user.tenantId;
  const [supplier, owner, bizOwner, type, cat, parent, dept] = await Promise.all([
    db.supplier.count({ where: { id: d.supplierId, tenantId: t } }),
    db.membership.count({ where: { userId: d.ownerId, companyId: d.companyId } }),
    d.businessOwnerId ? db.membership.count({ where: { userId: d.businessOwnerId, companyId: d.companyId } }) : 1,
    d.typeId ? db.contractType.count({ where: { id: d.typeId, tenantId: t } }) : 1,
    d.categoryId ? db.category.count({ where: { id: d.categoryId, tenantId: t } }) : 1,
    d.parentId ? db.contract.count({ where: { id: d.parentId, tenantId: t } }) : 1,
    d.departmentId ? db.department.count({ where: { id: d.departmentId, companyId: d.companyId } }) : 1,
  ]);
  if (!supplier) return fail("Choose a supplier.");
  if (!owner || !bizOwner) return fail("Owners must be users of this company.");
  if (!type || !cat || !parent || !dept) return fail("Something you chose no longer exists. Please choose again.");
  if (values.id && d.parentId === values.id) return fail("A contract cannot be its own parent.");
  const data = { ...d };
  let id = values.id;
  if (id) {
    const old = await db.contract.findFirst({ where: { id, tenantId: t } });
    if (!old) return fail("Contract not found.");
    if (!EDITABLE.includes(old.status)) return fail("This contract cannot be changed now.");
    await db.contract.update({ where: { id }, data });
    await log(user, id, "updated", { name: d.name });
  } else {
    const tpl = values.templateId ? await db.contractTemplate.findFirst({ where: { id: values.templateId, tenantId: t, isActive: true } }) : null;
    const created = await db.$transaction(async (tx) => {
      const c = await tx.contract.create({ data: { ...data, tenantId: t, number: await nextContractNumber(tx, d.companyId), createdById: user.id } });
      if (tpl) await tx.contractVersion.create({ data: { contractId: c.id, versionNo: 1, source: "template", text: await templateText(c.id, tpl.body, tx), note: `From template "${tpl.name}"`, byName: user.name, byUserId: user.id } });
      return c;
    });
    id = created.id;
    await log(user, id, "created", { number: created.number, name: d.name });
  }
  revalidatePath("/contracts");
  redirect(`/contracts/${id}?msg=${encodeURIComponent("Contract saved.")}`);
}

async function templateText(contractId: string, body: string, tx: typeof db | Parameters<Parameters<typeof db.$transaction>[0]>[0] = db) {
  const c = await tx.contract.findUniqueOrThrow({ where: { id: contractId }, include: { supplier: true, company: true, owner: true } });
  const addr = [c.supplier.addressLine1, c.supplier.city, c.supplier.countryCode].filter(Boolean).join(", ");
  return fillTemplate(body, {
    supplier: c.supplier.name, "supplier address": addr, company: c.company.legalName || c.company.name, "contract name": c.name,
    "contract number": c.number, "start date": formatDate(c.startDate), "end date": c.evergreen ? "no fixed end date" : formatDate(c.endDate),
    value: formatMoney(c.totalValue, c.currencyCode), "annual value": formatMoney(c.annualValue, c.currencyCode), currency: c.currencyCode,
    "notice days": c.noticeDays == null ? "" : String(c.noticeDays), owner: c.owner.name, today: formatDate(new Date()),
  });
}

const log = (user: CurrentUser, id: string, action: string, details: Record<string, unknown> = {}) =>
  audit({ tenantId: user.tenantId, userId: user.id, action: `contract.${action}`, entityType: "Contract", entityId: id, details: details as never });

export async function contractAction(fd: FormData) {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  const op = String(fd.get("op") ?? "");
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!c) redirect("/contracts");
  const manage = canManageContracts(user, c.companyId);
  const go = (q: Record<string, string>) => redirect(`/contracts/${id}?${new URLSearchParams(q)}`);
  const done = (msg: string) => { revalidatePath("/contracts"); revalidatePath("/dashboard"); go({ msg }); };
  const fail = (error: string) => go({ error });
  const set = (data: Parameters<typeof db.contract.update>[0]["data"]) => db.contract.update({ where: { id }, data });

  switch (op) {
    case "submit": {
      if (!manage) return fail("You cannot submit contracts.");
      if (!["DRAFT", "REJECTED", "NEGOTIATION"].includes(c.status)) return fail("This contract cannot be submitted now.");
      if (!(await db.contractVersion.count({ where: { contractId: id } }))) return fail("Add the contract text first: create it from a template or upload the file, so approvers can read it.");
      const company = await db.company.findUniqueOrThrow({ where: { id: c.companyId } });
      const value = Number(c.totalValue) || Number(c.annualValue);
      const amount = await toCompanyCurrency(value, c.currencyCode, company.currencyCode);
      const chain = await buildChain({ companyId: c.companyId, docType: "CONTRACT", amount, departmentId: c.departmentId, categoryIds: c.categoryId ? [c.categoryId] : [] });
      await db.$transaction(async (tx) => {
        await startApproval(tx, { tenantId: c.tenantId, companyId: c.companyId, docType: "CONTRACT", docId: id }, chain);
        await tx.contract.update({ where: { id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date(), approvedAt: null, rejectedReason: null } });
      });
      await log(user, id, "submitted", { approvers: chain.map((s) => s.label) });
      await emailContractApprovers(id);
      return done(`Sent for approval: ${[...new Set(chain.map((s) => s.label))].join(" → ")}.`);
    }
    case "approve":
    case "reject": {
      if (c.status !== "PENDING_APPROVAL") return fail("This contract is not waiting for approval.");
      const comment = String(fd.get("reason") ?? "").trim().slice(0, 500) || null;
      if (op === "reject" && !comment) return fail("Please give a reason for rejecting.");
      const r = await decide(user, "CONTRACT", id, c.createdById, op === "approve", comment);
      if ("error" in r) return fail(r.error ?? "Not allowed.");
      if (r.outcome === "REJECTED") {
        await set({ status: "REJECTED", rejectedReason: comment });
        await log(user, id, "rejected", { reason: comment, step: r.label });
        await emailContractDecision(id, false, user.name, comment);
        return done("Rejected. The owner can change it and submit it again.");
      }
      await log(user, id, "approved", { step: r.label });
      if (r.outcome === "WAITING") {
        await emailContractApprovers(id);
        return done("Your approval is recorded. The contract moves on to the next approver.");
      }
      await set({ status: "APPROVED", approvedAt: new Date() });
      await emailContractDecision(id, true, user.name, null);
      return done("Approved. When it is signed, mark it as active.");
    }
    case "withdraw": {
      if (!manage || c.status !== "PENDING_APPROVAL") return fail("Nothing to withdraw.");
      await cancelOpenTasks("CONTRACT", id);
      await set({ status: "DRAFT", submittedAt: null });
      await log(user, id, "withdrawn");
      return done("Withdrawn from approval. It is a draft again.");
    }
    case "upload": {
      if (!manage) return fail("You cannot add versions.");
      if (["ENDED", "TERMINATED", "PENDING_APPROVAL"].includes(c.status)) return fail(c.status === "PENDING_APPROVAL" ? "Withdraw it from approval before adding a new version." : "This contract is closed.");
      const f = checkContractFile(fd.get("file"));
      if (typeof f === "string") return fail(f);
      const v = await addVersion(id, { source: "upload", byName: user.name, byUserId: user.id, note: String(fd.get("note") ?? "").trim().slice(0, 500) || null, file: f });
      // New text after approval means it must be approved again.
      if (c.status === "APPROVED") await set({ status: "NEGOTIATION", approvedAt: null });
      await log(user, id, "version_added", { version: v.versionNo, file: v.fileName });
      return done(`Version ${v.versionNo} added.${c.status === "APPROVED" ? " The text changed after approval, so it needs approval again." : ""}${v.text ? "" : " This file type cannot be compared (only Word and text files can)."}`);
    }
    case "from_template": {
      if (!manage) return fail("You cannot add versions.");
      const tpl = await db.contractTemplate.findFirst({ where: { id: String(fd.get("templateId") ?? ""), tenantId: user.tenantId, isActive: true } });
      if (!tpl) return fail("Choose a template.");
      const v = await addVersion(id, { source: "template", byName: user.name, byUserId: user.id, text: await templateText(id, tpl.body), note: `From template "${tpl.name}"` });
      await log(user, id, "version_added", { version: v.versionNo, template: tpl.name });
      return done(`Version ${v.versionNo} created from "${tpl.name}". Download it as Word to edit.`);
    }
    case "share": {
      if (!manage) return fail("You cannot share contracts.");
      if (["ENDED", "TERMINATED"].includes(c.status)) return fail("This contract is closed.");
      if (!(await db.contractVersion.count({ where: { contractId: id } }))) return fail("Add the contract text first, then share it.");
      const role = fd.get("role") === "legal" ? "legal" : "supplier";
      const recipientEmail = String(fd.get("email") ?? "").trim().toLowerCase();
      const recipientName = String(fd.get("name") ?? "").trim().slice(0, 100) || null;
      if (!/^\S+@\S+\.\S+$/.test(recipientEmail)) return fail("Enter the recipient's email address.");
      const share = await db.contractShare.create({ data: { contractId: id, token: randomBytes(24).toString("base64url"), role, recipientName, recipientEmail, createdById: user.id } });
      if (["DRAFT", "REJECTED"].includes(c.status)) await set({ status: "NEGOTIATION" });
      const sent = await emailShareLink(id, { ...share, recipientEmail }, { name: user.name, email: user.email }, String(fd.get("message") ?? "").trim().slice(0, 2000) || null);
      await log(user, id, "shared", { role, email: recipientEmail, emailed: sent });
      return done(sent ? `Link emailed to ${recipientEmail}.` : `Link created for ${recipientEmail}. Email is not set up, so copy the link below and send it yourself.`);
    }
    case "revoke_share": {
      if (!manage) return fail("Not allowed.");
      await db.contractShare.updateMany({ where: { id: String(fd.get("shareId") ?? ""), contractId: id }, data: { revokedAt: new Date() } });
      await log(user, id, "share_revoked");
      return done("Link switched off.");
    }
    case "activate": {
      if (!manage) return fail("Not allowed.");
      if (c.status !== "APPROVED") return fail("Only approved contracts can be marked as signed.");
      const signed = String(fd.get("signedAt") ?? "");
      const f = fd.get("file");
      if (f instanceof File && f.size) {
        const ok = checkContractFile(f);
        if (typeof ok === "string") return fail(ok);
        await addVersion(id, { source: "signed", byName: user.name, byUserId: user.id, note: "Signed copy", file: ok });
      }
      await set({ status: "ACTIVE", signedAt: signed ? new Date(signed) : new Date() });
      await db.contractShare.updateMany({ where: { contractId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await log(user, id, "activated");
      return done("Marked as signed and active. Review links were switched off.");
    }
    case "terminate":
    case "end": {
      if (!manage) return fail("Not allowed.");
      if (["ENDED", "TERMINATED"].includes(c.status)) return fail("Already closed.");
      await cancelOpenTasks("CONTRACT", id);
      await set(op === "end" ? { status: "ENDED" } : { status: "TERMINATED", terminatedAt: new Date() });
      await db.contractShare.updateMany({ where: { contractId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await log(user, id, op === "end" ? "ended" : "terminated", { reason: String(fd.get("reason") ?? "").slice(0, 500) || undefined });
      return done(op === "end" ? "Marked as ended." : "Marked as terminated.");
    }
    case "reopen": {
      if (!manage || !["ENDED", "TERMINATED"].includes(c.status)) return fail("Not allowed.");
      await set({ status: c.signedAt ? "ACTIVE" : "DRAFT", terminatedAt: null });
      await log(user, id, "reopened");
      return done("Reopened.");
    }
  }
  return fail("Unknown action.");
}
