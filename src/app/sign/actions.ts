"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nameCase, sendMail, emailEnabled, APP_URL } from "@/lib/email";
import { afterSignature, currentSigner, hashCode, newCode } from "@/lib/contract-sign";

async function mySigner(token: string) {
  const s = token.length > 20 ? await db.contractSigner.findUnique({ where: { token }, include: { contract: { include: { company: true, owner: true } } } }) : null;
  if (!s || s.declinedAt || s.signedAt || s.contract.status !== "SIGNING") return null;
  const cur = await currentSigner(s.contractId);
  return cur?.id === s.id ? s : null;
}

export async function sendSignCode(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const s = await mySigner(token);
  if (!s) redirect(`/sign/${token}`);
  if (!emailEnabled()) redirect(`/sign/${token}?error=${encodeURIComponent("Email is not available at the moment. Please contact the sender.")}`);
  if (s.codeExpires && s.codeExpires.getTime() - 14 * 60_000 > Date.now()) redirect(`/sign/${token}?code=1&error=${encodeURIComponent("A code was sent less than a minute ago. Please check your email (also the spam folder).")}`);
  const code = newCode();
  await db.contractSigner.update({ where: { id: s.id }, data: { codeHash: hashCode(code, token), codeExpires: new Date(Date.now() + 15 * 60_000), codeTries: 0 } });
  await sendMail({ to: s.email, subject: `Your signing code: ${code}`, lines: [`Dear ${nameCase(s.name)},`, `Your code to sign "${s.contract.name}" is:`, code, "It is valid for 15 minutes. If you did not ask for it, you can ignore this email."], closing: s.contract.company.name });
  redirect(`/sign/${token}?code=1`);
}

export async function signContract(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const back = (e: string) => redirect(`/sign/${token}?code=1&error=${encodeURIComponent(e)}`);
  const s = await mySigner(token);
  if (!s) redirect(`/sign/${token}`);
  if (fd.get("consent") !== "on") return back("Please tick the box to confirm you agree to sign electronically.");
  const code = String(fd.get("code") ?? "").replace(/\D/g, "");
  if (!s.codeHash || !s.codeExpires || s.codeExpires < new Date()) return back("The code has expired. Please ask for a new code.");
  if (s.codeTries >= 5) return back("Too many wrong codes. Please ask for a new code.");
  if (hashCode(code, token) !== s.codeHash) {
    await db.contractSigner.update({ where: { id: s.id }, data: { codeTries: { increment: 1 } } });
    return back("The code is not correct.");
  }
  const kind = fd.get("kind") === "drawn" ? "drawn" : "typed";
  const text = String(fd.get("typedName") ?? "").trim().slice(0, 100);
  const image = String(fd.get("signatureImage") ?? "");
  if (kind === "typed" && text.length < 2) return back("Please type your full name as your signature.");
  if (kind === "drawn" && (!image.startsWith("data:image/png;base64,") || image.length < 800 || image.length > 400_000)) return back("Please draw your signature in the box.");
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || null;
  const done = await db.contractSigner.updateMany({
    where: { id: s.id, signedAt: null },
    data: { signedAt: new Date(), signatureKind: kind, signatureText: kind === "typed" ? text : null, signatureImage: kind === "drawn" ? image : null, ip, userAgent: h.get("user-agent")?.slice(0, 300) ?? null, codeHash: null },
  });
  if (!done.count) redirect(`/sign/${token}`);
  await audit({ tenantId: s.contract.tenantId, action: "contract.signer_signed", entityType: "Contract", entityId: s.contractId, details: { signer: s.email, kind, ip } });
  await afterSignature(s.contractId);
  redirect(`/sign/${token}?signed=1`);
}

export async function declineSigning(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  const s = await mySigner(token);
  if (!s) redirect(`/sign/${token}`);
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500);
  if (!reason) redirect(`/sign/${token}?error=${encodeURIComponent("Please tell us why you decline.")}`);
  await db.contractSigner.update({ where: { id: s.id }, data: { declinedAt: new Date(), declineReason: reason } });
  await db.contractSigner.updateMany({ where: { contractId: s.contractId, signedAt: null, declinedAt: null }, data: { declinedAt: new Date(), declineReason: "Cancelled: another signer declined" } });
  await db.contract.update({ where: { id: s.contractId }, data: { status: "APPROVED" } });
  await audit({ tenantId: s.contract.tenantId, action: "contract.signer_declined", entityType: "Contract", entityId: s.contractId, details: { signer: s.email, reason } });
  await sendMail({ to: s.contract.owner.email, subject: `${s.name} declined to sign ${s.contract.number}`, lines: [`Hello ${nameCase(s.contract.owner.name)},`, `${nameCase(s.name)} declined to sign "${s.contract.name}".`, `Reason: ${reason}`], button: { label: "Open the contract", url: `${APP_URL}/contracts/${s.contractId}?tab=approvals` }, closing: false });
  redirect(`/sign/${token}?declined=1`);
}
