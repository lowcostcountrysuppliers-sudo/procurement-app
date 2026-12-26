"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { createSession, destroySession, getCurrentUser, hashPassword, verifyPassword } from "@/lib/auth";
import { findInvitation } from "@/lib/invitations";
import { accessBlock, addMonths, today } from "@/lib/subscription";
import { passwordsOff } from "@/lib/microsoft";
import { BUILT_IN_ROLES } from "@/lib/permissions";
import { COUNTRIES, CURRENCIES, DEFAULT_TAX_CODES } from "@/lib/reference-data";

// `values` refills the form after an error, because React clears forms after a submit.
export type FormState = { error?: string; values?: Record<string, string> } | undefined;

async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

const signupSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name"),
  email: z.email("Please enter a valid email").transform((e) => e.toLowerCase()),
  password: z.string().min(10, "Password must be at least 10 characters"),
  companyName: z.string().trim().min(2, "Please enter your company name"),
  country: z.enum(COUNTRIES.map((c) => c.code) as [string, ...string[]]),
  currency: z.string().optional(),
});

export async function signup(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = Object.fromEntries(formData) as Record<string, string>;
  const values = { name: raw.name, email: raw.email, companyName: raw.companyName, country: raw.country, currency: raw.currency };
  // An invitation sets the email, the trial length and the modules; the visitor cannot change them.
  const token = String(formData.get("invite") ?? "");
  const invitation = await findInvitation(token ? { token } : { email: String(raw.email ?? "").trim().toLowerCase() });
  if (token && !invitation) return { error: "This invitation is no longer valid. Please ask for a new one, or sign up without it.", values };
  if (invitation) raw.email = values.email = invitation.email;
  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };
  const { name, email, password, companyName, country, currency } = parsed.data;

  if (await db.user.findUnique({ where: { email } })) {
    return { error: "An account with this email already exists. Please log in.", values };
  }

  const currencyCode = currency && CURRENCIES.some((c) => c.code === currency) ? currency : COUNTRIES.find((c) => c.code === country)!.currency;
  const passwordHash = await hashPassword(password);

  // One transaction: the customer account, its first company, the built-in roles,
  // default tax codes and the first admin user.
  const user = await db.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: companyName, ...(invitation ? { modulesOff: invitation.modulesOff } : {}),
        trialEndsAt: invitation ? new Date(today().getTime() + invitation.trialDays * 86_400_000) : addMonths(new Date(), 1),
      },
    });
    if (invitation) await tx.customerInvitation.update({ where: { id: invitation.id, acceptedAt: null }, data: { acceptedAt: new Date(), tenantId: tenant.id } });
    const company = await tx.company.create({
      data: { tenantId: tenant.id, name: companyName, countryCode: country, currencyCode },
    });
    await tx.role.createMany({
      data: BUILT_IN_ROLES.map((r) => ({ tenantId: tenant.id, key: r.key, name: r.name, permissions: r.permissions, isBuiltIn: true })),
    });
    await tx.taxCode.createMany({
      data: (DEFAULT_TAX_CODES[country] ?? []).map((t) => ({ ...t, tenantId: tenant.id, companyId: company.id })),
    });
    const adminRole = await tx.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key: "admin" } } });
    const created = await tx.user.create({ data: { tenantId: tenant.id, email, name, passwordHash, lastLoginAt: new Date() } });
    await tx.membership.create({
      data: { tenantId: tenant.id, userId: created.id, companyId: company.id, roleId: adminRole.id },
    });
    return created;
  });

  await audit({ tenantId: user.tenantId, userId: user.id, action: "tenant.signup", ipAddress: await clientIp() });
  await createSession(user.id);
  redirect("/dashboard");
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string().min(1),
});

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = Object.fromEntries(formData) as Record<string, string>;
  const values = { email: raw.email };
  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) return { error: "Please enter your email and password.", values };
  const { email, password } = parsed.data;

  const user = await db.user.findUnique({ where: { email }, include: { tenant: true, memberships: { select: { role: { select: { permissions: true } } } } } });
  const ok = user?.passwordHash && user.isActive && (await verifyPassword(user.passwordHash, password));
  if (!user || !ok) {
    if (user) await audit({ tenantId: user.tenantId, userId: user.id, action: "user.login_failed", ipAddress: await clientIp() });
    return { error: "Email or password is incorrect.", values };
  }

  if (passwordsOff(user.tenant) && !user.memberships.some((m) => m.role.permissions.includes("admin.settings"))) return { error: "Your company uses Microsoft to sign in. Please click \"Sign in with Microsoft\".", values };

  const blocked = await accessBlock(user.tenant);
  if (blocked === "locked") return { error: "Your company's trial or subscription has ended, so the account is locked. Please contact us to continue. Your data is safe.", values };
  if (blocked) return { error: "Your company's account is paused. Please contact us to reopen it. Your data is safe.", values };

  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "user.login", ipAddress: await clientIp() });
  await createSession(user.id);
  redirect("/dashboard");
}

export async function logout() {
  const user = await getCurrentUser();
  if (user) await audit({ tenantId: user.tenantId, userId: user.id, action: "user.logout" });
  await destroySession();
  redirect("/login");
}
