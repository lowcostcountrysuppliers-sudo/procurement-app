"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { addVersion, checkContractFile } from "@/lib/contract-versions";
import { docxReviewInfo } from "@/lib/contract-files";
import { emailSupplierAgreed, emailVersionReceived, emailContractComment } from "@/lib/contract-mail";

const OPEN = ["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "PENDING_APPROVAL", "APPROVED"];

async function loadShare(token: string) {
  const share = token.length > 20 ? await db.contractShare.findUnique({ where: { token }, include: { contract: true } }) : null;
  return share && !share.revokedAt && OPEN.includes(share.contract.status) ? share : null;
}

// Public: a supplier or Legal reviewer uploads their edited version through the secret link.
export async function uploadSharedVersion(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const typed = String(fd.get("name") ?? "").trim().slice(0, 100);
  const back = (q: string) => redirect(`/share/c/${token}?${q}${typed ? `&n=${encodeURIComponent(typed)}` : ""}`);
  const share = await loadShare(token);
  if (!share) return back("error=closed");
  if (share.mode === "pdf") return back(`error=${encodeURIComponent("This link is for review only. Please send your comments below.")}`);
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  if (!name) return back("error=name");
  const f = checkContractFile(fd.get("file"));
  if (typeof f === "string") return back(`error=${encodeURIComponent(f)}`);
  let note = String(fd.get("note") ?? "").trim().slice(0, 1000) || null;
  // Tracked-changes links: warn the buyer if the returned Word file has no tracked changes.
  let warning: string | null = null;
  if (/\.docx$/i.test(f.name) && (share.mode === "tracked" || share.mode === "locked")) {
    const info = await docxReviewInfo(new Uint8Array(await f.arrayBuffer()));
    if (info && !info.protectedNow) warning = "The Word protection was switched off in the returned file. Please compare the versions carefully.";
    else if (info && share.mode === "tracked" && !info.tracked) warning = "The returned file shows no tracked changes. Please compare the versions to check.";
  }
  if (warning) note = `${note ? `${note}\n` : ""}⚠ ${warning}`;
  const v = await addVersion(share.contractId, { source: share.role, byName: `${name} (${share.role === "legal" ? "Legal" : "supplier"})`, note, file: f });
  const c = share.contract;
  if (c.status === "PENDING_APPROVAL") await db.approvalTask.updateMany({ where: { docType: "CONTRACT", docId: c.id, status: "PENDING" }, data: { status: "SKIPPED" } });
  await db.contract.update({
    where: { id: c.id },
    data: { agreedVersionNo: null, supplierAgreedAt: null, supplierAgreedBy: null, buyerAgreedAt: null, buyerAgreedById: null, ...(c.status !== "REJECTED" ? { status: "NEGOTIATION", approvedAt: null } : {}) },
  });
  await audit({ tenantId: c.tenantId, action: "contract.version_received", entityType: "Contract", entityId: c.id, details: { version: v.versionNo, by: name, role: share.role, warning } });
  after(() => emailVersionReceived(c.id, v.versionNo, name, share.role, note));
  back("uploaded=1");
}

// Public: the supplier agrees the latest version.
export async function agreeSharedVersion(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const typed = String(fd.get("name") ?? "").trim().slice(0, 100);
  const back = (q: string) => redirect(`/share/c/${token}?${q}${typed ? `&n=${encodeURIComponent(typed)}` : ""}`);
  const share = await loadShare(token);
  if (!share || share.role !== "supplier" || !["DRAFT", "NEGOTIATION", "REJECTED"].includes(share.contract.status)) return back("error=closed");
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  if (!name) return back("error=name");
  const versionNo = Number(fd.get("versionNo"));
  const latest = await db.contractVersion.findFirst({ where: { contractId: share.contractId }, orderBy: { versionNo: "desc" }, select: { versionNo: true } });
  if (!latest || latest.versionNo !== versionNo) return back(`error=${encodeURIComponent("A newer version is available. Please download and check it first.")}`);
  const c = share.contract;
  const buyerOk = !!c.buyerAgreedAt && c.agreedVersionNo === versionNo;
  await db.contract.update({
    where: { id: c.id },
    data: {
      agreedVersionNo: versionNo, supplierAgreedAt: new Date(), supplierAgreedBy: `${name} (${share.recipientEmail ?? "supplier"})`,
      ...(buyerOk ? { status: "AGREED" } : { buyerAgreedAt: null, buyerAgreedById: null, status: "NEGOTIATION" }),
    },
  });
  await audit({ tenantId: c.tenantId, action: "contract.supplier_agreed", entityType: "Contract", entityId: c.id, details: { version: versionNo, by: name } });
  after(() => emailSupplierAgreed(c.id, versionNo, name, buyerOk));
  back("agreed=1");
}

// Public: a comment from the supplier or Legal.
export async function commentShared(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const typed = String(fd.get("name") ?? "").trim().slice(0, 100);
  const back = (q: string) => redirect(`/share/c/${token}?${q}${typed ? `&n=${encodeURIComponent(typed)}` : ""}`);
  const share = await loadShare(token);
  if (!share) return back("error=closed");
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  const text = String(fd.get("text") ?? "").trim().slice(0, 3000);
  if (!name) return back("error=name");
  if (!text) return back(`error=${encodeURIComponent("Please write your comment.")}`);
  const clause = String(fd.get("clause") ?? "").trim().slice(0, 150);
  await db.contractComment.create({ data: { contractId: share.contractId, source: share.role, byName: name, text: clause ? `[${clause}] ${text}` : text } });
  if (clause) await db.contractClauseReview.upsert({ where: { contractId_title: { contractId: share.contractId, title: clause } }, create: { contractId: share.contractId, title: clause, status: "ours", comment: `${name}: ${text}`.slice(0, 1000), byName: name }, update: { status: "ours", comment: `${name}: ${text}`.slice(0, 1000), byName: name } });
  after(() => emailContractComment(share.contractId, name, share.role, text));
  back("commented=1");
}
