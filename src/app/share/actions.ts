"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { addVersion, checkContractFile } from "@/lib/contract-versions";
import { emailVersionReceived } from "@/lib/contract-mail";

// Public: a supplier or Legal reviewer uploads their edited version through the secret link.
export async function uploadSharedVersion(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const back = (q: string) => redirect(`/share/c/${token}?${q}`);
  const share = token.length > 20 ? await db.contractShare.findUnique({ where: { token }, include: { contract: true } }) : null;
  if (!share || share.revokedAt || ["ENDED", "TERMINATED", "ACTIVE"].includes(share.contract.status)) return back("error=closed");
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  if (!name) return back("error=name");
  const f = checkContractFile(fd.get("file"));
  if (typeof f === "string") return back(`error=${encodeURIComponent(f)}`);
  const note = String(fd.get("note") ?? "").trim().slice(0, 1000) || null;
  const v = await addVersion(share.contractId, { source: share.role, byName: `${name} (${share.role === "legal" ? "Legal" : "supplier"})`, note, file: f });
  const c = share.contract;
  if (c.status === "APPROVED" || c.status === "PENDING_APPROVAL") {
    if (c.status === "PENDING_APPROVAL") await db.approvalTask.updateMany({ where: { docType: "CONTRACT", docId: c.id, status: "PENDING" }, data: { status: "SKIPPED" } });
    await db.contract.update({ where: { id: c.id }, data: { status: "NEGOTIATION", approvedAt: null } });
  }
  await audit({ tenantId: c.tenantId, action: "contract.version_received", entityType: "Contract", entityId: c.id, details: { version: v.versionNo, by: name, role: share.role } });
  await emailVersionReceived(c.id, v.versionNo, name, share.role, note);
  back("uploaded=1");
}
