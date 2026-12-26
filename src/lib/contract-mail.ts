import "server-only";
import { db } from "@/lib/db";
import { activeDeciders, latestRound } from "@/lib/approvals";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { formatMoney } from "@/lib/po";
import { tellTeams } from "@/lib/teams";

async function info(id: string) {
  return db.contract.findUniqueOrThrow({
    where: { id },
    select: {
      id: true, number: true, name: true, totalValue: true, currencyCode: true, createdById: true, companyId: true,
      company: { select: { name: true } }, supplier: { select: { name: true } },
      owner: { select: { name: true, email: true } }, businessOwner: { select: { name: true, email: true } },
    },
  });
}
// The name of a contract can say too much for a whole channel (an employment contract, for example), so it is left out.
const value = (c: Awaited<ReturnType<typeof info>>): [string, string][] => (c.totalValue != null ? [["Total value", formatMoney(c.totalValue, c.currencyCode)]] : []);
const open = (id: string) => ({ label: "Open the contract", url: `${APP_URL}/contracts/${id}` });

export async function emailContractApprovers(id: string) {
  const c = await info(id);
  const { users } = await activeDeciders("CONTRACT", id, c.createdById);
  const by = await db.user.findUnique({ where: { id: c.createdById }, select: { name: true } });
  const done = (await latestRound("CONTRACT", id)).filter((t) => t.status === "APPROVED" && t.decidedById);
  const deciders = new Map((await db.user.findMany({ where: { id: { in: done.map((t) => t.decidedById!) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const already = done.map((t) => `${nameCase(deciders.get(t.decidedById!) ?? "?")} (${t.label.replace(/^Any /, "")})`);
  await Promise.all([tellTeams(c.companyId, "approval", {
    title: "A contract waits for approval", path: `/contracts/${c.id}`,
    facts: [["Contract", c.number], ["Supplier", c.supplier.name], ["From", by ? nameCase(by.name) : "A colleague"], ["Waiting for", users.map((u) => nameCase(u.name)).join(", ") || "Nobody yet"]], amounts: value(c),
  }), ...users.map((u) => sendMail({
    to: u.email, subject: `Approval needed: contract ${c.number} · ${c.supplier.name}`,
    lines: [`Hello ${nameCase(u.name)},`, `${by ? nameCase(by.name) : "A colleague"} asks for your approval of contract ${c.number} "${c.name}" with ${c.supplier.name}${c.totalValue != null ? `, total value ${formatMoney(c.totalValue, c.currencyCode)}` : ""}.`, ...(already.length ? [`Already approved by: ${already.join(", ")}.`] : []), "Open it to read the latest version and approve or reject."],
    button: open(c.id), closing: `${c.company.name} purchasing`,
  }))]);
}

export async function emailContractDecision(id: string, approved: boolean, decidedBy: string, reason: string | null) {
  const c = await info(id);
  const to = [c.owner.email];
  const teams = tellTeams(c.companyId, "decided", {
    title: `A contract is ${approved ? "approved" : "rejected"}`, path: `/contracts/${c.id}`,
    facts: [["Contract", c.number], ["Supplier", c.supplier.name], [approved ? "Last approver" : "Rejected by", nameCase(decidedBy)], ["Owner", nameCase(c.owner.name)]], amounts: value(c),
  });
  await sendMail({
    to, subject: `Contract ${c.number} ${approved ? "approved" : "rejected"}`,
    lines: approved
      ? [`Hello ${nameCase(c.owner.name)},`, `Contract ${c.number} "${c.name}" with ${c.supplier.name} is fully approved. Open it to send it for e-signature, or mark it as signed if it was signed on paper.`]
      : [`Hello ${nameCase(c.owner.name)},`, `${nameCase(decidedBy)} rejected contract ${c.number} "${c.name}".`, `Reason: ${reason ?? "-"}`, "You can change it and submit it again."],
    button: open(c.id), closing: `${c.company.name} purchasing`,
  });
  await teams;
}

export async function emailShareLink(id: string, share: { token: string; role: string; mode: string; recipientName: string | null; recipientEmail: string }, sender: { name: string; email: string }, message: string | null) {
  const c = await info(id);
  return sendMail({
    to: share.recipientEmail,
    subject: `${share.role === "legal" ? "Legal review" : "Contract for review"}: ${c.name} (${c.number})`,
    lines: [
      `Dear ${share.recipientName ? nameCase(share.recipientName) : "Sir or Madam"},`,
      share.role === "legal"
        ? `Please review the contract "${c.name}" with ${c.supplier.name}.`
        : `Please review our contract "${c.name}" between ${c.company.name} and ${c.supplier.name}.`,
      ...(message ? [message] : []),
      share.mode === "pdf"
        ? "Use the button below to read and download it (no login needed). You can send comments and confirm your agreement on the same page."
        : "Use the button below to download the latest version (no login needed). If you make changes, please upload your edited Word file on the same page. When you are happy with the text, click “We agree”.",
    ],
    button: { label: "Open the contract", url: `${APP_URL}/share/c/${share.token}` },
    replyTo: sender.email, fromName: `${nameCase(sender.name)} (${c.company.name})`,
    closing: `${nameCase(sender.name)}\n${c.company.name}`,
  });
}

export async function emailVersionReceived(id: string, versionNo: number, by: string, role: string, note: string | null) {
  const c = await info(id);
  await sendMail({
    to: [c.owner.email],
    subject: `New version of contract ${c.number} from ${by}`,
    lines: [`Hello ${nameCase(c.owner.name)},`, `${by} (${role === "legal" ? "Legal" : c.supplier.name}) uploaded version ${versionNo} of contract "${c.name}".`, ...(note ? [`Their note: ${note}`] : []), "Open the contract to see what changed compared with the previous version."],
    button: { label: "See the changes", url: `${APP_URL}/contracts/${c.id}` }, closing: `${c.company.name} purchasing`,
  });
}

export async function emailSupplierAgreed(id: string, versionNo: number, by: string, bothAgreed: boolean) {
  const c = await info(id);
  await sendMail({
    to: c.owner.email, subject: `${c.supplier.name} agreed contract ${c.number} (version ${versionNo})`,
    lines: [`Hello ${nameCase(c.owner.name)},`, `${nameCase(by)} from ${c.supplier.name} agreed version ${versionNo} of "${c.name}".`,
      bothAgreed ? "You agreed the same version, so it is ready for approval." : "Open the contract and click “We agree” too, then submit it for approval."],
    button: open(c.id), closing: false,
  });
}

export async function emailContractComment(id: string, by: string, role: string, text: string) {
  const c = await info(id);
  await sendMail({
    to: c.owner.email, subject: `Comment on contract ${c.number} from ${role === "legal" ? "Legal" : c.supplier.name}`,
    lines: [`Hello ${nameCase(c.owner.name)},`, `${nameCase(by)} wrote:`, text],
    button: open(c.id), closing: false,
  });
}
