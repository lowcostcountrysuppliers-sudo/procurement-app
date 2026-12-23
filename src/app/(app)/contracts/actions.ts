"use server";

import { after } from "next/server";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { activeDeciders, buildChain, cancelOpenTasks, decide, startApproval } from "@/lib/approvals";
import { contractReadiness, asTermDefs, asTermValues, builtInValues, termValuesForText, canManageContracts, canViewContracts, contractSchema, fillTemplate, nextContractNumber, termKey } from "@/lib/contracts";
import { INCOTERMS } from "@/lib/suppliers";
import { composeBody, contractTermDefs } from "@/lib/clauses";
import { addVersion, checkContractFile } from "@/lib/contract-versions";
import { emailContractApprovers, emailContractDecision, emailShareLink } from "@/lib/contract-mail";
import { toCompanyCurrency } from "@/lib/po";

export type ContractFormState = { error?: string; values?: Record<string, string> };

const FIELDS = ["id", "companyId", "name", "typeId", "supplierId", "categoryId", "ownerId", "businessOwnerId", "departmentId", "parentId", "internalRef", "description", "currencyCode", "totalValue", "annualValue", "startDate", "endDate", "noticeDays", "templateId", "paymentTermId", "incoterm", "incotermPlace"];
const EDITABLE = ["DRAFT", "REJECTED", "NEGOTIATION", "AGREED", "APPROVED", "ACTIVE"];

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
  const upload = !values.id && fd.get("file") instanceof File && (fd.get("file") as File).size > 0 ? checkContractFile(fd.get("file")) : null;
  if (typeof upload === "string") return fail(upload);
  const finalNow = !values.id && fd.get("final") === "on";
  if (finalNow && !upload) return fail("To send it straight for approval, upload the final contract file.");
  const t = user.tenantId;
  if (d.incoterm && !(INCOTERMS as readonly string[]).includes(d.incoterm)) return fail("Incoterm must be an Incoterms 2020 code, e.g. FCA.");
  if (d.paymentTermId && !(await db.paymentTerm.count({ where: { id: d.paymentTermId, tenantId: user.tenantId } }))) return fail("Choose the payment terms again.");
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
    // Changing the details after both sides agreed (or after approval) means agreeing again.
    const reset = ["AGREED", "APPROVED"].includes(old.status) ? { ...NO_AGREEMENT, status: "NEGOTIATION" as const, approvedAt: null } : {};
    await db.contract.update({ where: { id }, data: { ...data, ...reset } });
    await log(user, id, "updated", { name: d.name, ...(Object.keys(reset).length ? { agreementCleared: true } : {}) });
  } else {
    const tpl = values.templateId ? await db.contractTemplate.findFirst({ where: { id: values.templateId, tenantId: t, isActive: true } }) : null;
    const pickedIds = tpl ? [] : fd.getAll("clauseIds").map(String);
    const picked = pickedIds.length ? (await db.contractClause.findMany({ where: { tenantId: t, id: { in: pickedIds } } })).sort((a, b) => a.sortOrder - b.sortOrder) : [];
    const created = await db.$transaction(async (tx) => {
      const sup = await tx.supplier.findUnique({ where: { id: d.supplierId }, select: { termsTemplateId: true } });
      const tcId = sup?.termsTemplateId ?? (await tx.termsTemplate.findFirst({ where: { companyId: d.companyId, isDefault: true, isActive: true }, select: { id: true } }))?.id ?? null;
      const c = await tx.contract.create({ data: { ...data, tenantId: t, templateId: tpl?.id ?? null, termsTemplateId: tcId, number: await nextContractNumber(tx, d.companyId), createdById: user.id } });
      if (tpl) await tx.contractVersion.create({ data: { contractId: c.id, versionNo: 1, source: "template", text: await templateText(c.id, tpl.body, tx), note: `From template "${tpl.name}"`, byName: user.name, byUserId: user.id } });
      else if (picked.length) await tx.contractVersion.create({ data: { contractId: c.id, versionNo: 1, source: "clause", text: await templateText(c.id, composeBody(null, picked), tx), note: `Built from ${picked.length} library clauses`, byName: user.name, byUserId: user.id } });
      return c;
    });
    id = created.id;
    await log(user, id, "created", { number: created.number, name: d.name });
    if (upload) {
      const v = await addVersion(id, { source: "upload", byName: user.name, byUserId: user.id, note: "Contract file uploaded at creation", file: upload });
      await log(user, id, "version_added", { version: v.versionNo, file: v.fileName });
      if (finalNow) {
        const f2 = new FormData(); f2.set("id", id); f2.set("op", "final_submit");
        await contractAction(f2); // redirects to the approvals tab (or shows what is still missing)
      }
    }
  }
  revalidatePath("/contracts");
  const fresh = await db.contract.findUniqueOrThrow({ where: { id }, include: { template: true } });
  const needTerms = !values.id && asTermDefs(fresh.template?.terms).length > 0;
  redirect(needTerms ? `/contracts/${id}/terms?msg=${encodeURIComponent("Contract created. Now fill in the contract variables.")}` : `/contracts/${id}?msg=${encodeURIComponent("Contract saved.")}`);
}

const NO_AGREEMENT = { agreedVersionNo: null, supplierAgreedAt: null, supplierAgreedBy: null, buyerAgreedAt: null, buyerAgreedById: null };

// A new version or changed terms: agreement (and approval) no longer hold.
async function clearAgreement(c: { id: string; status: string }) {
  const back = ["AGREED", "APPROVED"].includes(c.status);
  await db.contract.update({ where: { id: c.id }, data: { ...NO_AGREEMENT, ...(back ? { status: "NEGOTIATION", approvedAt: null } : {}) } });
  return back;
}

async function templateText(contractId: string, body: string, tx: typeof db | Parameters<Parameters<typeof db.$transaction>[0]>[0] = db) {
  const c = await tx.contract.findUniqueOrThrow({ where: { id: contractId }, include: { supplier: true, company: true, owner: true, template: true, type: true, category: true, paymentTerm: true } });
  return fillTemplate(body, { ...termValuesForText(asTermDefs(c.template?.terms), asTermValues(c.terms)), ...builtInValues(c) });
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
  const TAB: Record<string, string> = { set_tc: "tc", upload: "documents", from_template: "documents", share: "documents", revoke_share: "documents", approve: "approvals", reject: "approvals", remind_approvers: "approvals", send_signature: "approvals", resend_signature: "approvals", cancel_signature: "approvals", activate: "approvals", comment: "activity", clause_reviews: "items" };
  const done = (msg: string) => { revalidatePath("/contracts"); revalidatePath("/dashboard"); go(TAB[op] ? { tab: TAB[op], msg } : { msg }); };
  const fail = (error: string) => go(TAB[op] ? { tab: TAB[op], error } : { error });
  const set = (data: Parameters<typeof db.contract.update>[0]["data"]) => db.contract.update({ where: { id }, data });

  const recordFinal = async (versionNo: number) => {
    await set({ agreedVersionNo: versionNo, buyerAgreedAt: new Date(), buyerAgreedById: user.id, supplierAgreedAt: new Date(), supplierAgreedBy: `Final contract, no negotiation (recorded by ${user.name})`, status: "AGREED" });
    await log(user, id, "agreed", { version: versionNo, final: true });
  };
  const submitNow = async () => {
    const ready = await contractReadiness(id);
    const missing = ready.filter((r) => !r.ok);
    if (missing.length) return go({ error: `Not ready for approval yet: ${missing.map((r) => r.label).join("; ")}.` });
    const company = await db.company.findUniqueOrThrow({ where: { id: c.companyId } });
    const value = Number(c.totalValue) || Number(c.annualValue);
    const amount = await toCompanyCurrency(value, c.currencyCode, company.currencyCode);
    const chain = await buildChain({ companyId: c.companyId, docType: "CONTRACT", amount, departmentId: c.departmentId, categoryIds: c.categoryId ? [c.categoryId] : [] });
    await db.$transaction(async (tx) => {
      await startApproval(tx, { tenantId: c.tenantId, companyId: c.companyId, docType: "CONTRACT", docId: id }, chain);
      await tx.contract.update({ where: { id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date(), approvedAt: null, rejectedReason: null } });
    });
    await log(user, id, "submitted", { approvers: chain.map((s) => s.label) });
    after(() => emailContractApprovers(id));
    revalidatePath("/contracts"); revalidatePath("/dashboard");
    return go({ tab: "approvals", msg: `Sent for approval: ${[...new Set(chain.map((s) => s.label))].join(" → ")}.` });
  };

  switch (op) {
    case "submit": {
      if (!manage) return fail("You cannot submit contracts.");
      if (!["AGREED", "REJECTED"].includes(c.status)) return fail("Both sides must agree the final version before it goes for approval.");
      return submitNow();
    }
    case "set_tc": {
      if (!manage) return fail("You cannot change this contract.");
      if (!["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status)) return fail("Terms & Conditions cannot be changed now.");
      const choice = String(fd.get("termsTemplateId") ?? "");
      let data: { termsTemplateId: string | null; termsText: string | null };
      if (choice === "__own") {
        const text = String(fd.get("termsText") ?? "").replace(/\r/g, "").trim().slice(0, 50_000);
        if (!text) return fail("Write the Terms & Conditions for this contract, or choose a saved one.");
        data = { termsTemplateId: null, termsText: text };
      } else if (choice) {
        if (!(await db.termsTemplate.count({ where: { id: choice, companyId: c.companyId } }))) return fail("Choose the Terms & Conditions again.");
        data = { termsTemplateId: choice, termsText: null };
      } else data = { termsTemplateId: null, termsText: null };
      if (data.termsTemplateId === c.termsTemplateId && data.termsText === c.termsText) return done("No changes.");
      await set(data);
      await clearAgreement(c);
      await log(user, id, "terms_conditions_changed", { template: data.termsTemplateId, own: !!data.termsText });
      return done("Terms & Conditions saved.");
    }
    case "final_submit": {
      // A ready, final contract: skip negotiation and send it straight for approval.
      if (!manage) return fail("You cannot submit contracts.");
      if (!["DRAFT", "NEGOTIATION", "AGREED", "REJECTED"].includes(c.status)) return fail("Not possible now.");
      const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" } });
      if (!latest) return fail("Upload the final contract (PDF or Word) first.");
      await recordFinal(latest.versionNo);
      return submitNow();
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
        after(() => emailContractDecision(id, false, user.name, comment));
        return done("Rejected. The owner can change it and submit it again.");
      }
      await log(user, id, "approved", { step: r.label });
      if (r.outcome === "WAITING") {
        after(() => emailContractApprovers(id));
        return done("Your approval is recorded. The contract moves on to the next approver.");
      }
      await set({ status: "APPROVED", approvedAt: new Date() });
      after(() => emailContractDecision(id, true, user.name, null));
      return done(manage ? "Approved. Next, send it for e-signature (Approvals & signature tab)." : "Approved. Thank you. The contract owner now sends it for signature.");
    }
    case "remind_approvers": {
      if (!manage || c.status !== "PENDING_APPROVAL") return fail("Not waiting for approval.");
      const { users } = await activeDeciders("CONTRACT", id, c.createdById);
      if (!users.length) return fail("Nobody can approve this step yet. Give a user this role in Settings → Users.");
      after(() => emailContractApprovers(id));
      await log(user, id, "approvers_reminded", { to: users.map((u) => u.email) });
      return done(`Reminder emailed to ${users.map((u) => u.name).join(", ")}.`);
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
      if (c.status === "SIGNING") return fail("It is out for signature. Cancel the signing first.");
      const v = await addVersion(id, { source: "upload", byName: user.name, byUserId: user.id, note: String(fd.get("note") ?? "").trim().slice(0, 500) || null, file: f });
      const wasAgreed = !!c.buyerAgreedAt || !!c.supplierAgreedAt;
      const back = await clearAgreement(c);
      if (c.status === "DRAFT") await set({ status: "NEGOTIATION" });
      await log(user, id, "version_added", { version: v.versionNo, file: v.fileName });
      if (fd.get("final") === "on") { await recordFinal(v.versionNo); return submitNow(); }
      return done(`Version ${v.versionNo} added.${back ? " The text changed, so both sides must agree again before approval." : wasAgreed ? " The earlier agreement was cleared: both sides must agree this version." : ""}${v.text ? "" : " This file type cannot be compared (only Word and text files can)."}`);
    }
    case "from_template": {
      if (!manage) return fail("You cannot add versions.");
      const tpl = await db.contractTemplate.findFirst({ where: { id: String(fd.get("templateId") ?? ""), tenantId: user.tenantId, isActive: true } });
      if (!tpl) return fail("Choose a template.");
      if (["SIGNING", "ENDED", "TERMINATED"].includes(c.status)) return fail("Not possible now.");
      if (c.templateId !== tpl.id) await set({ templateId: tpl.id });
      const v = await addVersion(id, { source: "template", byName: user.name, byUserId: user.id, text: await templateText(id, tpl.body), note: `From template "${tpl.name}"` });
      await clearAgreement(c);
      await log(user, id, "version_added", { version: v.versionNo, template: tpl.name });
      return done(`Version ${v.versionNo} created from "${tpl.name}". Download it as Word to edit.`);
    }
    case "share": {
      if (!manage) return fail("You cannot share contracts.");
      if (["ENDED", "TERMINATED"].includes(c.status)) return fail("This contract is closed.");
      if (!(await db.contractVersion.count({ where: { contractId: id } }))) return fail("Add the contract text first, then share it.");
      if (["SIGNING", "ACTIVE", "PENDING_APPROVAL"].includes(c.status)) return fail("Not possible now.");
      const role = fd.get("role") === "legal" ? "legal" : "supplier";
      const mode = ["pdf", "locked", "tracked", "edit"].includes(String(fd.get("mode"))) ? String(fd.get("mode")) : "tracked";
      const recipientEmail = String(fd.get("email") ?? "").trim().toLowerCase();
      const recipientName = String(fd.get("name") ?? "").trim().slice(0, 100) || null;
      if (!/^\S+@\S+\.\S+$/.test(recipientEmail)) return fail("Enter the recipient's email address.");
      const share = await db.contractShare.create({ data: { contractId: id, token: randomBytes(24).toString("base64url"), role, mode, recipientName, recipientEmail, createdById: user.id } });
      if (["DRAFT", "REJECTED"].includes(c.status)) await set({ status: "NEGOTIATION" });
      const sent = await emailShareLink(id, { ...share, recipientEmail }, { name: user.name, email: user.email }, String(fd.get("message") ?? "").trim().slice(0, 2000) || null);
      await log(user, id, "shared", { role, mode, email: recipientEmail, emailed: sent });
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
      if (c.status !== "APPROVED") return fail("Only approved contracts can be marked as signed. If it is out for e-signature, wait for the signers or cancel the signing.");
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
    case "agree": {
      if (!manage) return fail("You cannot agree contracts.");
      if (!["DRAFT", "NEGOTIATION", "REJECTED"].includes(c.status)) return fail("Not possible now.");
      const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" } });
      if (!latest) return fail("Add the contract document first.");
      const outside = fd.get("supplierOutside") === "on";
      const sameVersion = c.agreedVersionNo === latest.versionNo;
      const supplierOk = outside || (sameVersion && !!c.supplierAgreedAt);
      const data = {
        agreedVersionNo: latest.versionNo, buyerAgreedAt: new Date(), buyerAgreedById: user.id,
        ...(outside ? { supplierAgreedAt: new Date(), supplierAgreedBy: `${String(fd.get("supplierName") ?? "").trim().slice(0, 100) || "Supplier"} (confirmed outside the system, recorded by ${user.name})` } : sameVersion ? {} : { supplierAgreedAt: null, supplierAgreedBy: null }),
        status: supplierOk ? ("AGREED" as const) : ("NEGOTIATION" as const),
      };
      await set(data);
      await log(user, id, "agreed", { version: latest.versionNo, supplierOutside: outside });
      return done(supplierOk ? `Both sides agree version ${latest.versionNo}. It is ready for approval.` : `You agreed version ${latest.versionNo}. Waiting for the supplier to agree it through their link.`);
    }
    case "unagree": {
      if (!manage || !["AGREED", "NEGOTIATION"].includes(c.status)) return fail("Not possible now.");
      await set({ ...NO_AGREEMENT, status: "NEGOTIATION" });
      await log(user, id, "agreement_cleared");
      return done("Agreement cleared. The contract is back in negotiation.");
    }
    case "comment": {
      const text = String(fd.get("text") ?? "").trim().slice(0, 3000);
      if (!text) return fail("Write a comment first.");
      await db.contractComment.create({ data: { contractId: id, source: "team", byName: user.name, byUserId: user.id, text } });
      revalidatePath(`/contracts/${id}`);
      return redirect(`/contracts/${id}?tab=activity`);
    }
    case "send_signature": {
      if (!manage) return fail("Not allowed.");
      if (c.status !== "APPROVED") return fail("Only approved contracts can be sent for signature.");
      const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" } });
      if (!latest) return fail("No document to sign.");
      const signers: { side: string; name: string; email: string; title: string | null }[] = [];
      for (let i = 0; i < 4; i++) {
        const name = String(fd.get(`s_name_${i}`) ?? "").trim().slice(0, 100);
        const email = String(fd.get(`s_email_${i}`) ?? "").trim().toLowerCase().slice(0, 200);
        if (!name && !email) continue;
        if (!name || !/^\S+@\S+\.\S+$/.test(email)) return fail(`Signer ${i + 1}: enter a name and a valid email.`);
        signers.push({ side: fd.get(`s_side_${i}`) === "company" ? "company" : "supplier", name, email, title: String(fd.get(`s_title_${i}`) ?? "").trim().slice(0, 100) || null });
      }
      if (!signers.some((x) => x.side === "supplier") || !signers.some((x) => x.side === "company")) return fail("Add at least one signer for the supplier and one for your company.");
      const { newSignToken, emailSigner } = await import("@/lib/contract-sign");
      await db.$transaction(async (tx) => {
        await tx.contractSigner.deleteMany({ where: { contractId: id, signedAt: null } });
        for (const [i, x] of signers.entries()) await tx.contractSigner.create({ data: { contractId: id, order: i + 1, ...x, token: newSignToken(), versionNo: latest.versionNo } });
        await tx.contract.update({ where: { id }, data: { status: "SIGNING" } });
      });
      const first = await db.contractSigner.findFirstOrThrow({ where: { contractId: id }, orderBy: { order: "asc" } });
      const sent = await emailSigner(first.id);
      await log(user, id, "sent_for_signature", { signers: signers.map((x) => x.email), emailed: sent });
      return done(sent ? `Sent for signature. ${first.name} signs first; each signer is emailed in turn.` : "Signers saved, but email is not set up, so nobody was emailed. Set up email in Settings first.");
    }
    case "resend_signature": {
      if (!manage || c.status !== "SIGNING") return fail("Not possible now.");
      const { currentSigner, emailSigner } = await import("@/lib/contract-sign");
      const s = await currentSigner(id);
      if (!s) return fail("Nobody is waiting to sign.");
      const sent = await emailSigner(s.id);
      return done(sent ? `Reminder sent to ${s.name}.` : "Email is not set up.");
    }
    case "cancel_signature": {
      if (!manage || c.status !== "SIGNING") return fail("Not possible now.");
      await db.contractSigner.updateMany({ where: { contractId: id, signedAt: null, declinedAt: null }, data: { declinedAt: new Date(), declineReason: `Cancelled by ${user.name}` } });
      await set({ status: "APPROVED" });
      await log(user, id, "signature_cancelled");
      return done("Signing cancelled. The contract is approved and can be sent for signature again.");
    }
    case "add_clause": {
      if (!manage) return fail("You cannot change this contract.");
      if (!["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status)) return fail("Clauses cannot be added now.");
      let title = String(fd.get("title") ?? "").trim().slice(0, 150), body = String(fd.get("text") ?? "").trim().slice(0, 20_000);
      const clauseId = String(fd.get("clauseId") ?? "");
      if (clauseId) {
        const cl = await db.contractClause.findFirst({ where: { id: clauseId, tenantId: user.tenantId } });
        if (!cl) return fail("Choose a clause.");
        title = cl.title; body = cl.body;
      }
      if (!title || !body) return fail("A clause needs a title and its text.");
      const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" } });
      if (latest && !latest.text) return fail("The latest version is a PDF, so a clause cannot be added to it. Upload the Word file first.");
      const { clauseTitles } = await import("@/lib/contracts");
      const n = clauseTitles(latest?.text).length + 1;
      const filled = await templateText(id, `# ${n}. ${title}\n${body}`);
      const v = await addVersion(id, { source: "clause", byName: user.name, byUserId: user.id, text: `${latest?.text ? `${latest.text}\n\n` : ""}${filled}`, note: `Clause added: ${title}` });
      await clearAgreement(c);
      await log(user, id, "clause_added", { title, version: v.versionNo });
      revalidatePath(`/contracts/${id}`);
      return go({ tab: "items", msg: `Clause “${title}” added as version ${v.versionNo}.` });
    }
    case "clause_reviews": {
      if (!manage) return fail("Not allowed.");
      const titles = fd.getAll("title").map(String).slice(0, 100);
      for (const [i, title] of titles.entries()) {
        const status = String(fd.getAll("status")[i] ?? "open");
        const comment = String(fd.getAll("comment")[i] ?? "").trim().slice(0, 1000) || null;
        if (!["open", "agreed", "ours", "theirs"].includes(status)) continue;
        await db.contractClauseReview.upsert({ where: { contractId_title: { contractId: id, title } }, create: { contractId: id, title, status, comment, byName: user.name }, update: { status, comment, byName: user.name } });
      }
      await log(user, id, "clauses_reviewed");
      revalidatePath(`/contracts/${id}`);
      return redirect(`/contracts/${id}?tab=items&msg=${encodeURIComponent("Clause status saved.")}`);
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

// Contract terms wizard: saves one term (or all) and moves to the next.
export async function saveTerms(fd: FormData) {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId }, include: { template: true } });
  if (!c) redirect("/contracts");
  if (!canManageContracts(user, c.companyId)) redirect(`/contracts/${id}?error=${encodeURIComponent("You cannot change this contract.")}`);
  if (!["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status)) redirect(`/contracts/${id}?error=${encodeURIComponent("The terms cannot be changed now.")}`);
  const latestV = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" }, select: { text: true } });
  const defs = await contractTermDefs(c, latestV?.text);
  const vals = asTermValues(c.terms);
  const before = JSON.stringify(vals);
  let bad: string | null = null;
  defs.forEach((d, i) => {
    if (!fd.has(`t_${i}`)) return;
    const v = String(fd.get(`t_${i}`) ?? "").trim().slice(0, d.type === "longtext" ? 5000 : 500);
    if (v && d.type === "number" && !Number.isFinite(Number(v.replace(/,/g, "")))) bad = `${d.label} must be a number.`;
    if (v && d.type === "date" && Number.isNaN(new Date(v).getTime())) bad = `${d.label} must be a date.`;
    if (v && d.type === "list" && d.options && !d.options.includes(v)) bad = `Choose ${d.label} from the list.`;
    vals[termKey(d.label)] = v;
  });
  const i = Number(fd.get("i") ?? 0) || 0;
  const go = String(fd.get("go") ?? "next");
  if (bad) redirect(`/contracts/${id}/terms?i=${i}&error=${encodeURIComponent(bad)}`);
  const changed = JSON.stringify(vals) !== before;
  if (changed) {
    await db.contract.update({ where: { id }, data: { terms: vals } });
    // Our own template draft, not yet sent anywhere: put the new values straight into it.
    const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" } });
    if (latest?.source === "template" && c.template && c.status === "DRAFT") await db.contractVersion.update({ where: { id: latest.id }, data: { text: await templateText(id, c.template.body) } });
    if (c.buyerAgreedAt || c.supplierAgreedAt || c.status === "APPROVED") await clearAgreement(c);
    await log(user, id, "terms_updated");
  }
  revalidatePath(`/contracts/${id}`);
  if (go === "prev") redirect(`/contracts/${id}/terms?i=${Math.max(0, i - 1)}`);
  if (go === "next" && i + 1 < defs.length) redirect(`/contracts/${id}/terms?i=${i + 1}`);
  const missing = defs.filter((d) => d.required && !vals[termKey(d.label)]?.trim()).length;
  const msg = missing ? `Saved. ${missing} required variable${missing > 1 ? "s are" : " is"} still empty.` : "All contract variables are filled in.";
  const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" }, select: { source: true } });
  const hint = changed && c.status !== "DRAFT" && latest?.source !== "template" ? " To put the new values into the document, use “Create from template” or update the Word file." : "";
  redirect(`/contracts/${id}?msg=${encodeURIComponent(msg + hint)}`);
}

// ---- Contract items and pricing ----
const ITEM_LOCKED = ["PENDING_APPROVAL", "SIGNING", "ENDED", "TERMINATED"];
const num = (v: FormDataEntryValue | string | null) => { const s = String(v ?? "").trim().replace(/\s/g, ""); if (!s) return null; const n = Number(s.includes(",") && !s.includes(".") ? s.replace(",", ".") : s.replace(/,/g, "")); return Number.isFinite(n) ? n : NaN; };

async function itemContract(fd: FormData) {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!c) redirect("/contracts");
  const fail = (e: string) => redirect(`/contracts/${id}?tab=items&error=${encodeURIComponent(e)}`);
  if (!canManageContracts(user, c.companyId)) fail("You cannot change this contract.");
  if (ITEM_LOCKED.includes(c.status)) fail(c.status === "PENDING_APPROVAL" ? "Withdraw it from approval before changing items." : "Items cannot be changed now.");
  return { user, c, fail };
}

function itemData(fd: FormData | Record<string, string>, fail: (e: string) => never) {
  const g = (k: string) => (fd instanceof FormData ? String(fd.get(k) ?? "") : fd[k] ?? "").trim();
  const description = g("description").slice(0, 300);
  if (!description) fail("Each item needs a description.");
  const price = num(g("price"));
  if (price === null || Number.isNaN(price) || price < 0) fail(`Price of "${description}" must be a positive number.`);
  const minQty = num(g("minQty")), lead = num(g("leadTimeDays"));
  if (Number.isNaN(minQty) || Number.isNaN(lead)) fail(`Check the numbers of "${description}".`);
  const vu = g("validUntil");
  const validUntil = vu ? (vu.match(/^\d{4}-\d{2}-\d{2}$/) ? new Date(vu) : null) : null;
  const cur = g("currencyCode").toUpperCase();
  return {
    itemCode: g("itemCode").slice(0, 60) || null, description, unit: g("unit").slice(0, 20) || "pcs", price: price!,
    currencyCode: /^[A-Z]{3}$/.test(cur) ? cur : null, minQty: minQty ?? null, leadTimeDays: lead == null ? null : Math.round(lead),
    validUntil: validUntil && !Number.isNaN(validUntil.getTime()) ? validUntil : null, notes: g("notes").slice(0, 500) || null,
  };
}

async function afterItemsChange(c: { id: string; status: string; buyerAgreedAt: Date | null; supplierAgreedAt: Date | null }) {
  if (c.buyerAgreedAt || c.supplierAgreedAt || c.status === "APPROVED") await clearAgreement(c);
  revalidatePath(`/contracts/${c.id}`);
}

export async function saveItem(fd: FormData) {
  const { user, c, fail } = await itemContract(fd);
  const itemId = String(fd.get("itemId") ?? "");
  if (fd.get("delete") === "1") {
    await db.contractItem.deleteMany({ where: { id: itemId, contractId: c.id } });
    await log(user, c.id, "item_removed");
  } else {
    const data = itemData(fd, fail as (e: string) => never);
    if (itemId) await db.contractItem.updateMany({ where: { id: itemId, contractId: c.id }, data });
    else await db.contractItem.create({ data: { ...data, contractId: c.id, sortOrder: await db.contractItem.count({ where: { contractId: c.id } }) } });
    await log(user, c.id, itemId ? "item_updated" : "item_added", { item: data.description, price: data.price });
  }
  await afterItemsChange(c);
  redirect(`/contracts/${c.id}?tab=items`);
}

// Excel/CSV import: rows with an item code that already exists update that item (e.g. new prices); others are added.
export async function importItems(fd: FormData) {
  const { user, c, fail } = await itemContract(fd);
  const f = fd.get("file");
  if (!(f instanceof File) || !f.size) return fail("Choose an Excel (.xlsx) or CSV file.");
  if (!/\.(xlsx|csv|txt)$/i.test(f.name)) return fail("Use an Excel .xlsx or a .csv file. Old .xls files: save as .xlsx first.");
  if (f.size > 10 * 1024 * 1024) return fail("The file is larger than 10 MB.");
  const { readSheet, sheetDate } = await import("@/lib/sheet-import");
  const rows = await readSheet(f).catch(() => null);
  if (!rows || rows.length < 2) return fail("No rows found. The first row must be the column names.");
  const head = rows[0].map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h.startsWith(n)));
  const ix = { itemCode: col("itemcode", "code", "sku", "partno", "partnumber", "article"), description: col("description", "item", "name", "product"), unit: col("unit", "uom"), price: col("price", "unitprice"), currencyCode: col("currency"), minQty: col("minqty", "moq", "minimum"), leadTimeDays: col("leadtime", "lead"), validUntil: col("validuntil", "valid"), notes: col("notes", "note", "comment") };
  if (ix.description < 0 || ix.price < 0) return fail("The file needs at least the columns Description and Price.");
  const existing = new Map((await db.contractItem.findMany({ where: { contractId: c.id, itemCode: { not: null } } })).map((i) => [i.itemCode!.toLowerCase(), i.id]));
  let added = 0, updated = 0, n = await db.contractItem.count({ where: { contractId: c.id } });
  const ops = [];
  for (const [r, row] of rows.slice(1).entries()) {
    if (rows.length > 5001) return fail("At most 5,000 rows per import.");
    const rec: Record<string, string> = {};
    for (const [k, i] of Object.entries(ix)) rec[k] = i >= 0 ? row[i] ?? "" : "";
    if (!rec.description && !rec.price) continue;
    const vu = sheetDate(rec.validUntil);
    rec.validUntil = vu ? vu.toISOString().slice(0, 10) : "";
    const data = itemData(rec, ((e: string) => fail(`Row ${r + 2}: ${e}`)) as (e: string) => never);
    const hit = data.itemCode ? existing.get(data.itemCode.toLowerCase()) : undefined;
    if (hit) { ops.push(db.contractItem.update({ where: { id: hit }, data })); updated++; }
    else { ops.push(db.contractItem.create({ data: { ...data, contractId: c.id, sortOrder: n++ } })); added++; }
  }
  await db.$transaction(ops);
  await log(user, c.id, "items_imported", { added, updated, file: f.name });
  await afterItemsChange(c);
  redirect(`/contracts/${c.id}?tab=items&msg=${encodeURIComponent(`Import done: ${added} added, ${updated} updated.`)}`);
}

// Renewal alert: record the answers and the decision (renew / renegotiate / let it end).
export async function saveRenewal(fd: FormData) {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!c) redirect("/contracts");
  const back = (q: Record<string, string>) => redirect(`/contracts/${id}/renewal?${new URLSearchParams(q)}`);
  if (!canViewContracts(user) || !(canManageContracts(user, c.companyId) || c.businessOwnerId === user.id)) return back({ error: "You cannot decide this renewal." });
  if (c.status !== "ACTIVE") return back({ error: "Only active contracts can be renewed." });
  const decision = String(fd.get("decision") ?? "");
  if (!["renew", "renegotiate", "end"].includes(decision)) return back({ error: "Choose a decision." });
  const pick = (k: string) => String(fd.get(k) ?? "").slice(0, 20);
  const answers = { satisfied: pick("satisfied"), needed: pick("needed"), price: pick("price"), note: String(fd.get("note") ?? "").trim().slice(0, 1000) };
  let extended: Date | null = null;
  if (decision === "renew" && fd.get("extend") === "on" && c.endDate && !c.autoRenew) { extended = new Date(c.endDate); extended.setUTCFullYear(extended.getUTCFullYear() + 1); }
  await db.contract.update({
    where: { id },
    data: {
      renewalDecision: decision, renewalNote: JSON.stringify(answers), renewalDecidedAt: new Date(), renewalDecidedById: user.id,
      ...(decision === "end" ? { autoRenew: false } : {}), ...(extended ? { endDate: extended } : {}),
    },
  });
  if (answers.note) await db.contractComment.create({ data: { contractId: id, source: "team", byName: user.name, byUserId: user.id, text: `Renewal decision: ${decision}. ${answers.note}` } });
  await log(user, id, "renewal_decided", { decision, ...answers, extendedTo: extended?.toISOString().slice(0, 10) });
  revalidatePath("/contracts"); revalidatePath("/contracts/renewals"); revalidatePath("/dashboard");
  back({ msg: decision === "end" ? "Saved: let it end. Automatic renewal is switched off. Remember to send the written notice in time." : decision === "renew" ? `Saved: renew.${extended ? ` New end date: ${extended.toISOString().slice(0, 10)}.` : ""}` : "Saved: renegotiate. Start the new contract when ready." });
}

// Edit or remove one clause (section) of the latest version: saved as a new version.
export async function editClause(fd: FormData) {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  const n = Number(fd.get("n") ?? -1);
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!c) redirect("/contracts");
  const back = (e: string) => redirect(`/contracts/${id}/clause?n=${n}&error=${encodeURIComponent(e)}`);
  if (!canManageContracts(user, c.companyId)) return back("You cannot change this contract.");
  if (!["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status)) return back("Clauses cannot be changed now.");
  const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" } });
  if (!latest?.text || latest.fileName) return back("The latest version is an uploaded file. Edit the file and upload it again.");
  if (Number(fd.get("versionNo")) !== latest.versionNo) return back("A newer version was added meanwhile. Please check the clause again.");
  const { splitSections, joinSections } = await import("@/lib/contracts");
  const { pre, sections } = splitSections(latest.text);
  if (!sections[n]) return back("Clause not found.");
  const old = sections[n].title;
  let note: string;
  if (fd.get("op") === "remove") {
    sections.splice(n, 1); note = `Clause removed: ${old}`;
  } else {
    const title = String(fd.get("title") ?? "").trim().slice(0, 150), body = String(fd.get("body") ?? "").replace(/\r/g, "").trim().slice(0, 20_000);
    if (!title || !body) return back("A clause needs a title and its text.");
    if (title === old && body === sections[n].body) redirect(`/contracts/${id}?tab=items&msg=${encodeURIComponent("No changes.")}`);
    sections[n] = { title, body }; note = `Clause edited: ${title}`;
  }
  const v = await addVersion(id, { source: "clause", byName: user.name, byUserId: user.id, text: joinSections(pre, sections), note });
  await clearAgreement(c);
  await log(user, id, "clause_edited", { title: old, version: v.versionNo, removed: fd.get("op") === "remove" });
  revalidatePath(`/contracts/${id}`);
  redirect(`/contracts/${id}?tab=items&msg=${encodeURIComponent(`${note} (version ${v.versionNo}).`)}`);
}
