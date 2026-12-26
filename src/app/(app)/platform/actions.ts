"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { emailEnabled, nameCase, sendMail } from "@/lib/email";
import { hashCode, newCode } from "@/lib/contract-sign";
import { SWITCHES } from "@/lib/modules";
import { disconnectQuickbooks } from "@/lib/quickbooks";
import { disconnectXero } from "@/lib/xero";
import { requirePlatformAdmin, requirePlatformOwner } from "@/lib/platform";
import { addMonths, platformEmails, today } from "@/lib/subscription";
import { CURRENCIES } from "@/lib/reference-data";

const to = (path: string, q: Record<string, string>) => redirect(`${path}?${new URLSearchParams(q)}`);

export async function sendPlatformCode() {
  const { user, session } = await requirePlatformOwner();
  const page = "/platform/verify";
  if (!emailEnabled()) return to(page, { error: "Email sending is not set up on the server, so no code can be sent." });
  if (session.platformCodeExpires && session.platformCodeExpires.getTime() - 14 * 60_000 > Date.now()) {
    return to(page, { sent: "1", error: "A code was sent less than a minute ago. Please check your email (also the spam folder)." });
  }
  const code = newCode();
  await db.session.update({ where: { id: session.id }, data: { platformCodeHash: hashCode(code, session.id), platformCodeExpires: new Date(Date.now() + 15 * 60_000), platformCodeTries: 0 } });
  const ok = await sendMail({
    to: user.email, subject: `Your platform panel code: ${code}`,
    lines: [`Hello ${nameCase(user.name)},`, "Your code to open the platform panel is:", code, "It is valid for 15 minutes. If you did not ask for it, change your password now."],
  });
  to(page, ok ? { sent: "1" } : { sent: "1", error: "The email could not be sent right now. We keep trying, so it may arrive in a few minutes." });
}

export async function verifyPlatformCode(fd: FormData) {
  const { user, session } = await requirePlatformOwner();
  const fail = (error: string) => to("/platform/verify", { sent: "1", error });
  const code = String(fd.get("code") ?? "").replace(/\D/g, "");
  // Counting the try and checking the limit in one step, so parallel guesses cannot get around it.
  const { count } = await db.session.updateMany({
    where: { id: session.id, platformCodeHash: { not: null }, platformCodeExpires: { gt: new Date() }, platformCodeTries: { lt: 5 } },
    data: { platformCodeTries: { increment: 1 } },
  });
  if (!count) return fail("The code has expired or was tried too many times. Please ask for a new code.");
  if (hashCode(code, session.id) !== session.platformCodeHash) return fail("The code is not correct.");
  await db.session.update({ where: { id: session.id }, data: { platformCodeHash: null, platformCodeExpires: null, platformUntil: new Date(Date.now() + 12 * 3_600_000) } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "platform.opened" });
  redirect("/platform");
}

const dateField = z.string().refine((v) => v === "" || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), "Date is not valid").transform((v) => (v ? new Date(v) : null));
const schema = z.object({
  trialEndsAt: dateField, paidFrom: dateField, paidUntil: dateField,
  seats: z.union([z.literal("").transform(() => null), z.coerce.number({ message: "Seats must be a number" }).int("Seats must be a whole number").min(1, "Seats must be at least 1").max(100_000)]),
  pricePerUser: z.union([z.literal("").transform(() => null), z.coerce.number({ message: "Price must be a number" }).min(0, "Price cannot be negative").max(1_000_000)]),
  priceCurrency: z.string().refine((v) => CURRENCIES.some((c) => c.code === v), "Choose a currency"),
  platformNotes: z.string().trim().max(2000).transform((v) => v || null),
}).refine((d) => !d.paidFrom || !d.paidUntil || d.paidUntil >= d.paidFrom, "The paid end date is before the start date")
  .refine((d) => d.trialEndsAt || d.paidFrom || d.paidUntil, "Enter a trial end date or a paid period");

const plain = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? null : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? Number(v) : v);

export async function saveCustomer(fd: FormData) {
  const admin = await requirePlatformAdmin();
  const id = String(fd.get("id") ?? "");
  const page = `/platform/${encodeURIComponent(id)}`;
  const t = await db.tenant.findUnique({ where: { id } });
  if (!t) redirect("/platform");
  const keys = ["trialEndsAt", "paidFrom", "paidUntil", "seats", "pricePerUser", "priceCurrency", "platformNotes"];
  const parsed = schema.safeParse(Object.fromEntries(keys.map((k) => [k, String(fd.get(k) ?? "").trim()])));
  if (!parsed.success) return to(page, { error: parsed.error.issues[0].message });
  // Switches of modules that are not listed here (added in a later version) stay as they are.
  const known = SWITCHES.map((m) => m.key as string);
  const modulesOff = [...t.modulesOff.filter((k) => !known.includes(k)), ...known.filter((k) => fd.get(`module_${k}`) !== "on")];
  const data = { ...parsed.data, modulesOff };
  const changes = Object.entries(data)
    .map(([k, v]) => ({ field: k, from: plain(t[k as keyof typeof t]) || null, to: plain(v) || null }))
    .filter((c) => c.from !== c.to);
  await db.tenant.update({ where: { id }, data });
  // Without this the connection would keep one of the few places. The choices of the customer stay saved.
  if (modulesOff.includes("xero")) for (const l of await db.xeroLink.findMany({ where: { tenantId: id, connectionId: { not: null } } })) await disconnectXero(l.companyId);
  if (modulesOff.includes("quickbooks")) for (const l of await db.quickbooksLink.findMany({ where: { tenantId: id, refreshToken: { not: null } } })) await disconnectQuickbooks(l.companyId);
  if (changes.length) await audit({ tenantId: id, userId: admin.id, action: "platform.customer_updated", entityType: "Tenant", entityId: id, details: { changes } as never });
  revalidatePath("/platform", "layout");
  to(page, { msg: "Saved." });
}

// One-click changes: extend the trial, pause or reopen the customer.
export async function customerAction(fd: FormData) {
  const admin = await requirePlatformAdmin();
  const id = String(fd.get("id") ?? "");
  const op = String(fd.get("op") ?? "");
  const page = `/platform/${encodeURIComponent(id)}`;
  const t = await db.tenant.findUnique({ where: { id } });
  if (!t) redirect("/platform");
  const log = (action: string, details = {}) => audit({ tenantId: id, userId: admin.id, action: `platform.${action}`, entityType: "Tenant", entityId: id, details });
  let msg = "";
  if (op === "extend_14" || op === "extend_month") {
    // From the current end date, or from today when the trial is already over.
    const from = t.trialEndsAt && t.trialEndsAt > today() ? t.trialEndsAt : today();
    const end = op === "extend_14" ? new Date(from.getTime() + 14 * 86_400_000) : addMonths(from, 1);
    await db.tenant.update({ where: { id }, data: { trialEndsAt: end } });
    await log("trial_extended", { until: plain(end) });
    msg = `Free trial extended to ${plain(end)}.`;
  } else if (op === "suspend") {
    if (await db.user.count({ where: { tenantId: id, email: { in: platformEmails() } } })) return to(page, { error: "This is your own company, so it cannot be paused." });
    await db.$transaction([
      db.tenant.update({ where: { id }, data: { suspendedAt: new Date() } }),
      db.session.deleteMany({ where: { user: { tenantId: id } } }),
    ]);
    await log("suspended");
    msg = `${t.name} is paused. Its users are signed out and cannot sign in. All data is kept.`;
  } else if (op === "reactivate") {
    await db.tenant.update({ where: { id }, data: { suspendedAt: null } });
    await log("reactivated");
    msg = `${t.name} is open again.`;
  } else return to(page, { error: "Unknown action." });
  revalidatePath("/platform", "layout");
  to(page, { msg });
}
