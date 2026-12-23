import "server-only";
import { contractPdfDetails, filledText } from "@/lib/contract-versions";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { textToPdf } from "@/lib/contract-files";
import { addVersion } from "@/lib/contract-versions";

export const hashCode = (code: string, token: string) => createHash("sha256").update(`${token}:${code}`).digest("hex");
export const newSignToken = () => randomBytes(24).toString("base64url");
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

// The signer whose turn it is (lowest order not yet signed), or null when all signed.
export async function currentSigner(contractId: string) {
  return db.contractSigner.findFirst({ where: { contractId, signedAt: null, declinedAt: null }, orderBy: { order: "asc" } });
}

export async function emailSigner(signerId: string) {
  const s = await db.contractSigner.findUniqueOrThrow({ where: { id: signerId }, include: { contract: { include: { company: true, supplier: true, owner: true } } } });
  const c = s.contract;
  return sendMail({
    to: s.email, subject: `Please sign: ${c.name} (${c.number})`,
    lines: [`Dear ${nameCase(s.name)},`, `${c.company.name} asks you to sign the contract "${c.name}" between ${c.company.name} and ${c.supplier.name} electronically.`,
      "Open the link, read the contract, confirm with a code we send to this email address, and sign. It takes about two minutes. No login is needed."],
    button: { label: "Review and sign", url: `${APP_URL}/sign/${s.token}` },
    replyTo: c.owner.email, fromName: `${c.company.name}`, closing: `${nameCase(c.owner.name)}\n${c.company.name}`,
  });
}

// After a signature: email the next signer, or finish: build the signed PDF and make the contract active.
export async function afterSignature(contractId: string) {
  const next = await currentSigner(contractId);
  if (next) { await emailSigner(next.id); return "next" as const; }
  const c = await db.contract.findUniqueOrThrow({ where: { id: contractId }, include: { signers: { orderBy: { order: "asc" } }, company: true, supplier: true, owner: true } });
  const versionNo = c.signers[0]?.versionNo;
  const v = await db.contractVersion.findFirst({ where: { contractId, versionNo } });
  const isPdf = !!v?.fileName && /\.pdf$/i.test(v.fileName) && v.data;
  const signatures = c.signers.map((s) => ({ name: s.name, title: s.title, side: s.side, signedAt: s.signedAt!, kind: s.signatureKind ?? "typed", text: s.signatureText, image: s.signatureImage, email: s.email, ip: s.ip }));
  const auditLines = [
    `Contract ${c.number} "${c.name}", version ${versionNo}, between ${c.company.name} and ${c.supplier.name}.`,
    ...c.signers.map((s) => `${s.signedAt!.toISOString().replace("T", " ").slice(0, 19)} UTC · ${s.name} <${s.email}> signed (${s.signatureKind}) after confirming a one-time code sent to that email · IP ${s.ip ?? "-"} · ${s.userAgent?.slice(0, 80) ?? ""}`),
    `Document fingerprint (SHA-256 of version ${versionNo}): ${createHash("sha256").update(v?.data ?? v?.text ?? "").digest("hex")}`,
  ];
  const pdf = await textToPdf(c.name, v?.text && !v.fileName ? await filledText(contractId, v.text) : v?.text ?? "", { subtitle: `${c.number} · version ${versionNo} · signed electronically`, signatures, audit: auditLines, basePdf: isPdf ? v!.data! : undefined, head: await contractPdfDetails(contractId, versionNo ?? 1, v?.createdAt) });
  const safe = `${c.number} ${c.name}`.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 80);
  const file = new File([new Uint8Array(pdf)], `${safe} signed.pdf`, { type: "application/pdf" });
  const signed = await addVersion(contractId, { source: "signed", byName: "E-signature", note: `Signed by ${c.signers.map((s) => s.name).join(", ")}`, file });
  await db.contract.update({ where: { id: contractId }, data: { status: "ACTIVE", signedAt: new Date() } });
  await db.contractShare.updateMany({ where: { contractId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit({ tenantId: c.tenantId, action: "contract.signed", entityType: "Contract", entityId: contractId, details: { version: signed.versionNo, signers: c.signers.map((s) => s.email) } });
  await Promise.all([
    ...c.signers.map((s) => sendMail({
      to: s.email, subject: `Signed: ${c.name} (${c.number})`,
      lines: [`Dear ${nameCase(s.name)},`, `Everyone has signed "${c.name}". You can download the signed PDF with the button below.`],
      button: { label: "Download the signed contract", url: `${APP_URL}/sign/${s.token}/download` }, closing: c.company.name,
    })),
    sendMail({ to: c.owner.email, subject: `Contract ${c.number} is signed and active`, lines: [`Hello ${nameCase(c.owner.name)},`, `All signers have signed "${c.name}". The signed PDF is saved as version ${signed.versionNo} and the contract is now active.`], button: { label: "Open the contract", url: `${APP_URL}/contracts/${c.id}` }, closing: false }),
  ]);
  return "done" as const;
}
