import "server-only";
import { db } from "@/lib/db";
import { activeDeciders } from "@/lib/approvals";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { formatMoney } from "@/lib/po";

async function info(id: string) {
  return db.contract.findUniqueOrThrow({
    where: { id },
    select: {
      id: true, number: true, name: true, totalValue: true, currencyCode: true, createdById: true,
      company: { select: { name: true } }, supplier: { select: { name: true } },
      owner: { select: { name: true, email: true } }, businessOwner: { select: { name: true, email: true } },
    },
  });
}
const open = (id: string) => ({ label: "Open the contract", url: `${APP_URL}/contracts/${id}` });

export async function emailContractApprovers(id: string) {
  const c = await info(id);
  const { users } = await activeDeciders("CONTRACT", id, c.createdById);
  const by = await db.user.findUnique({ where: { id: c.createdById }, select: { name: true } });
  await Promise.all(users.map((u) => sendMail({
    to: u.email, subject: `Approval needed: contract ${c.number} · ${c.supplier.name}`,
    lines: [`Hello ${nameCase(u.name)},`, `${by ? nameCase(by.name) : "A colleague"} asks for your approval of contract ${c.number} "${c.name}" with ${c.supplier.name}, total value ${formatMoney(c.totalValue, c.currencyCode)}.`, "Open it to read the latest version and approve or reject."],
    button: open(c.id), closing: `${c.company.name} purchasing`,
  })));
}

export async function emailContractDecision(id: string, approved: boolean, decidedBy: string, reason: string | null) {
  const c = await info(id);
  const to = [c.owner.email];
  await sendMail({
    to, subject: `Contract ${c.number} ${approved ? "approved" : "rejected"}`,
    lines: approved
      ? [`Hello ${nameCase(c.owner.name)},`, `Contract ${c.number} "${c.name}" with ${c.supplier.name} is fully approved. When it is signed, mark it as active.`]
      : [`Hello ${nameCase(c.owner.name)},`, `${nameCase(decidedBy)} rejected contract ${c.number} "${c.name}".`, `Reason: ${reason ?? "-"}`, "You can change it and submit it again."],
    button: open(c.id), closing: `${c.company.name} purchasing`,
  });
}

export async function emailShareLink(id: string, share: { token: string; role: string; recipientName: string | null; recipientEmail: string }, sender: { name: string; email: string }, message: string | null) {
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
      "Use the button below to download the latest version (no login needed). If you make changes, please upload your edited Word file on the same page, ideally with Track Changes on.",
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
