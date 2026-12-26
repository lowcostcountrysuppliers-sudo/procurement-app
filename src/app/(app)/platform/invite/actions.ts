"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { findInvitation, INVITE_VALID_DAYS, TRIAL_LENGTHS } from "@/lib/invitations";
import { MODULES, moduleOn, SWITCHES } from "@/lib/modules";
import { requirePlatformAdmin } from "@/lib/platform";
import { platformNotifyEmails } from "@/lib/subscription";
import { formatDate } from "@/lib/po";
import type { CustomerInvitation } from "@/generated/prisma/client";

const back = (q: Record<string, string>) => redirect(`/platform/invite?${new URLSearchParams(q)}`);
const validUntil = () => new Date(Date.now() + INVITE_VALID_DAYS * 86_400_000);

async function emailInvitation(i: CustomerInvitation, from: { name: string; email: string }) {
  const modules = ["Supplier Master", ...SWITCHES.filter((m) => moduleOn(i, m.key)).map((m) => m.name)];
  return sendMail({
    to: i.email, subject: `${nameCase(from.name)} invites ${i.companyName} to a free trial`,
    lines: [
      "Hello,",
      `${nameCase(from.name)} invites ${i.companyName} to try our purchasing software free for ${i.trialDays} days. No payment card is needed.`,
      `Included in your trial: ${modules.join(", ")}.`,
      "Click the button, choose a password, and your company is ready. The trial starts on the day you sign up.",
      "You will be the company admin: you manage the settings, add your colleagues and choose what each of them can do.",
      `This invitation is valid until ${formatDate(i.expiresAt)}. If you have a question, just reply to this email.`,
    ],
    button: { label: "Start the free trial", url: `${APP_URL}/signup?invite=${i.token}` },
    replyTo: platformNotifyEmails()[0], fromName: nameCase(from.name), closing: nameCase(from.name),
  });
}

const schema = z.object({
  companyName: z.string().trim().min(2, "Please enter the company name").max(150),
  email: z.email("Please enter a valid email").transform((e) => e.toLowerCase()),
  trialDays: z.coerce.number().refine((n) => (TRIAL_LENGTHS as readonly number[]).includes(n), "Choose the trial length"),
});

export type InviteState = { error?: string; values?: { companyName: string; email: string; trialDays: string; off: string[] } } | undefined;

export async function inviteCustomer(_prev: InviteState, fd: FormData): Promise<InviteState> {
  const admin = await requirePlatformAdmin();
  const raw = { companyName: String(fd.get("companyName") ?? ""), email: String(fd.get("email") ?? "").trim(), trialDays: String(fd.get("trialDays") ?? "") };
  const modulesOff = SWITCHES.map((m) => m.key as string).filter((k) => fd.get(`module_${k}`) !== "on");
  const values = { ...raw, off: modulesOff };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };
  if (MODULES.every((m) => modulesOff.includes(m.key))) return { error: "Choose at least one module.", values };
  const d = parsed.data;
  if (await db.user.count({ where: { email: d.email } })) return { error: `${d.email} already has an account.`, values };
  if (await findInvitation({ email: d.email })) return { error: `${d.email} already has an open invitation. Send it again or cancel it in the list below.`, values };
  const invitation = await db.customerInvitation.create({ data: { ...d, modulesOff, token: randomBytes(24).toString("base64url"), expiresAt: validUntil() } });
  await audit({ tenantId: admin.tenantId, userId: admin.id, action: "platform.customer_invited", entityType: "CustomerInvitation", entityId: invitation.id, details: { company: d.companyName } });
  const ok = await emailInvitation(invitation, admin);
  back(ok ? { msg: `Invitation emailed to ${d.email}.` } : { error: "The invitation is saved, but the email could not be sent right now. You can copy the link below and send it yourself." });
}

export async function invitationAction(fd: FormData) {
  const admin = await requirePlatformAdmin();
  const id = String(fd.get("id") ?? "");
  const i = await db.customerInvitation.findUnique({ where: { id } });
  if (!i || i.acceptedAt || i.cancelledAt) return back({ error: "This invitation is already used or cancelled." });
  if (fd.get("op") === "cancel") {
    await db.customerInvitation.update({ where: { id }, data: { cancelledAt: new Date() } });
    return back({ msg: `The invitation for ${i.companyName} is cancelled. Its link no longer works.` });
  }
  if (await db.user.count({ where: { email: i.email } })) return back({ error: `${i.email} already has an account.` });
  const other = await findInvitation({ email: i.email });
  if (other && other.id !== id) return back({ error: `${i.email} already has a newer open invitation.` });
  const renewed = await db.customerInvitation.update({ where: { id }, data: { expiresAt: validUntil() } });
  const ok = await emailInvitation(renewed, admin);
  back(ok ? { msg: `Invitation emailed to ${i.email} again.` } : { error: "The email could not be sent right now. You can copy the link and send it yourself." });
}
