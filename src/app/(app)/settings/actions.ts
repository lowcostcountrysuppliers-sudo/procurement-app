"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CURRENCIES, DEFAULT_TAX_CODES } from "@/lib/reference-data";
import { requireUser, hasPermission, hashPassword } from "@/lib/auth";
import { adminCompanies } from "@/lib/books-access";
import { db } from "@/lib/db";
import { shipToOf, usesSalesTax } from "@/lib/tax";
import { isPlatformAdmin } from "@/lib/platform";
import { seatError } from "@/lib/subscription";
import { audit } from "@/lib/audit";
import { passwordsOff } from "@/lib/microsoft";
import { APP_URL, nameCase, sendMail } from "@/lib/email";
import { ALL_COUNTRIES } from "@/lib/suppliers";
import { readSheet } from "@/lib/sheet-import";

async function requireAdmin() {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  return user;
}

const back = (path: string, msg: { error?: string; saved?: string }) =>
  redirect(`${path}?${new URLSearchParams(msg as Record<string, string>).toString()}`);

const isUniqueError = (e: unknown) => typeof e === "object" && e !== null && "code" in e && e.code === "P2002";

const categorySchema = z.object({
  code: z.string().trim().min(1, "Code is required").max(20, "Code is at most 20 characters"),
  name: z.string().trim().min(2, "Name is required").max(100),
  kind: z.enum(["DIRECT", "INDIRECT", ""]).catch("").transform((v) => v || null),
  glCode: z.string().trim().max(20).catch("").transform((v) => v || null),
});

export async function saveCategory(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/categories";
  const parsed = categorySchema.safeParse({ code: formData.get("code"), name: formData.get("name"), kind: formData.get("kind") ?? "", glCode: formData.get("glCode") ?? "" });
  if (!parsed.success) return back(path, { error: parsed.error.issues[0].message });
  const id = String(formData.get("id") ?? "");
  const isActive = id ? formData.get("isActive") === "on" : true;
  try {
    if (id) {
      const { count } = await db.category.updateMany({ where: { id, tenantId: user.tenantId }, data: { ...parsed.data, isActive } });
      if (!count) return back(path, { error: "Category not found." });
    } else {
      await db.category.create({ data: { ...parsed.data, tenantId: user.tenantId } });
    }
  } catch (e) {
    if (isUniqueError(e)) return back(path, { error: `Code "${parsed.data.code}" is already used.` });
    throw e;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "category.updated" : "category.created", entityType: "Category", details: { ...parsed.data, isActive } });
  revalidatePath(path);
  back(path, { saved: parsed.data.code });
}

const termSchema = z.object({
  code: z.string().trim().toUpperCase().min(1, "Code is required").max(20, "Code is at most 20 characters"),
  name: z.string().trim().min(2, "Name is required").max(100),
  days: z.coerce.number().int("Days must be a whole number").min(0, "Days cannot be negative").max(365, "Days must be 365 or less"),
});

export async function savePaymentTerm(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/payment-terms";
  const parsed = termSchema.safeParse({ code: formData.get("code"), name: formData.get("name"), days: formData.get("days") });
  if (!parsed.success) return back(path, { error: parsed.error.issues[0].message });
  const id = String(formData.get("id") ?? "");
  const isActive = id ? formData.get("isActive") === "on" : true;
  try {
    if (id) {
      const { count } = await db.paymentTerm.updateMany({ where: { id, tenantId: user.tenantId }, data: { ...parsed.data, isActive } });
      if (!count) return back(path, { error: "Payment term not found." });
    } else {
      await db.paymentTerm.create({ data: { ...parsed.data, tenantId: user.tenantId } });
    }
  } catch (e) {
    if (isUniqueError(e)) return back(path, { error: `Code "${parsed.data.code}" is already used.` });
    throw e;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "payment_term.updated" : "payment_term.created", entityType: "PaymentTerm", details: { ...parsed.data, isActive } });
  revalidatePath(path);
  back(path, { saved: parsed.data.code });
}

const companySchema = z.object({
  name: z.string().trim().min(2, "Company name is required").max(200),
  legalName: z.string().trim().max(200),
  vatNumber: z.string().trim().max(50),
  companyRegNo: z.string().trim().max(50),
  addressLine1: z.string().trim().max(200),
  addressLine2: z.string().trim().max(200),
  city: z.string().trim().max(100),
  postalCode: z.string().trim().max(20),
  phone: z.string().trim().max(50),
  email: z.string().trim().max(200),
  website: z.string().trim().max(200),
  defaultShipTo: z.string().trim().max(500),
  poPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,8}$/, "PO prefix: 1–8 letters or digits"),
  poApprovalLimit: z.coerce.number({ message: "Approval limit must be a number" }).min(0, "Approval limit cannot be negative"),
  deliveryReminderDays: z.coerce.number({ message: "Reminder days must be a number" }).int("Reminder days must be a whole number").min(0).max(60, "Reminder days: 0 to 60"),
  currencyCode: z.enum(CURRENCIES.map((c) => c.code) as [string, ...string[]], { message: "Choose the main currency." }),
});

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];

export async function saveCompany(formData: FormData) {
  const user = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const path = `/settings/company?company=${id}`;
  if (!user.memberships.some((m) => m.companyId === id)) return back("/settings/company", { error: "Company not found." });
  const raw = Object.fromEntries(Object.keys(companySchema.shape).map((k) => [k, String(formData.get(k) ?? "").replace(/\r\n/g, "\n")]));
  const parsed = companySchema.safeParse(raw);
  if (!parsed.success) return redirect(`${path}&error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const data: Record<string, unknown> = Object.fromEntries(
    Object.entries(parsed.data).map(([k, v]) => [k, typeof v === "string" && v === "" && k !== "name" ? null : v]),
  );
  const logo = formData.get("logo");
  if (logo instanceof File && logo.size > 0) {
    if (!LOGO_TYPES.includes(logo.type)) return redirect(`${path}&error=${encodeURIComponent("Logo must be a PNG, JPG, WebP, GIF or SVG image. Other formats (PDF, AI, EPS): save the logo as PNG first.")}`);
    if (logo.size > 1024 * 1024) return redirect(`${path}&error=${encodeURIComponent("Logo must be smaller than 1 MB.")}`);
    data.logo = new Uint8Array(await logo.arrayBuffer());
    data.logoMime = logo.type;
  }
  if (formData.get("removeLogo") === "on") Object.assign(data, { logo: null, logoMime: null });
  await db.company.update({ where: { id }, data });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "company.updated", entityType: "Company", entityId: id, details: { name: parsed.data.name, poApprovalLimit: parsed.data.poApprovalLimit, currencyCode: parsed.data.currencyCode } });
  revalidatePath("/", "layout");
  redirect(`${path}&saved=${encodeURIComponent(parsed.data.name)}`);
}

const termsSchema = z.object({
  companyId: z.string().min(1),
  name: z.string().trim().min(2, "Template name is required").max(100),
  body: z.string().trim().min(10, "Terms text is too short").max(50000),
});

export async function saveTerms(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/terms";
  const parsed = termsSchema.safeParse({ companyId: formData.get("companyId"), name: formData.get("name"), body: formData.get("body") });
  if (!parsed.success) return back(path, { error: parsed.error.issues[0].message });
  if (!user.memberships.some((m) => m.companyId === parsed.data.companyId)) return back(path, { error: "Company not found." });
  const id = String(formData.get("id") ?? "");
  const isDefault = formData.get("isDefault") === "on";
  const isActive = id ? formData.get("isActive") === "on" : true;
  const saved = await db.$transaction(async (tx) => {
    if (isDefault) await tx.termsTemplate.updateMany({ where: { companyId: parsed.data.companyId }, data: { isDefault: false } });
    if (id) {
      const existing = await tx.termsTemplate.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!existing) return null;
      return tx.termsTemplate.update({ where: { id }, data: { ...parsed.data, isDefault, isActive } });
    }
    return tx.termsTemplate.create({ data: { ...parsed.data, tenantId: user.tenantId, isDefault } });
  });
  if (!saved) return back(path, { error: "Template not found." });
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "terms.updated" : "terms.created", entityType: "TermsTemplate", entityId: saved.id, details: { name: saved.name } });
  revalidatePath(path);
  redirect(`${path}?saved=${encodeURIComponent(saved.name)}&edit=${saved.id}`);
}

const taxSchema = z.object({
  companyId: z.string().min(1),
  code: z.string().trim().toUpperCase().min(1, "Code is required").max(20),
  name: z.string().trim().min(2, "Name is required").max(100),
  ratePercent: z.coerce.number({ message: "Rate must be a number" }).min(0, "Rate cannot be negative").max(100, "Rate must be 100 or less"),
  kind: z.enum(["STANDARD", "REDUCED", "ZERO", "EXEMPT", "REVERSE_CHARGE"]),
});

export async function saveTaxCode(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/tax-codes";
  const parsed = taxSchema.safeParse(Object.fromEntries(["companyId", "code", "name", "ratePercent", "kind"].map((k) => [k, formData.get(k)])));
  if (!parsed.success) return back(path, { error: parsed.error.issues[0].message });
  if (!user.memberships.some((m) => m.companyId === parsed.data.companyId)) return back(path, { error: "Company not found." });
  const id = String(formData.get("id") ?? "");
  const isActive = id ? formData.get("isActive") === "on" : true;
  try {
    if (id) {
      const { count } = await db.taxCode.updateMany({ where: { id, tenantId: user.tenantId }, data: { ...parsed.data, isActive } });
      if (!count) return back(path, { error: "Tax code not found." });
    } else {
      await db.taxCode.create({ data: { ...parsed.data, tenantId: user.tenantId } });
    }
  } catch (e) {
    if (isUniqueError(e)) return back(path, { error: `Code "${parsed.data.code}" is already used in this company.` });
    throw e;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "tax_code.updated" : "tax_code.created", entityType: "TaxCode", details: { ...parsed.data, isActive } });
  revalidatePath(path);
  back(path, { saved: parsed.data.code });
}

const addressSchema = z.object({
  name: z.string().trim().min(2, "Give the address a short name, for example Austin plant").max(80),
  address: z.string().trim().min(5, "Enter the full address").max(400),
  taxRate: z.string().trim().transform((v) => Number(v.replace(",", ".").replace(/\s*%$/, "") || NaN)).refine((v) => v >= 0 && v <= 25, "Enter the sales tax as a number from 0 to 25, for example 8.25"),
});

export async function saveDeliveryAddress(formData: FormData) {
  const user = await requireAdmin(), companyId = String(formData.get("companyId") ?? ""), id = String(formData.get("id") ?? ""), path = "/settings/sales-tax";
  const company = adminCompanies(user).find((c) => c.id === companyId);
  if (!company || !usesSalesTax(company.countryCode)) return back(path, { error: "Company not found." });
  const parsed = addressSchema.safeParse(Object.fromEntries(["name", "address", "taxRate"].map((k) => [k, String(formData.get(k) ?? "").replace(/\r\n/g, "\n")])));
  if (!parsed.success) return back(path, { error: parsed.error.issues[0].message });
  const data = { ...parsed.data, taxRate: Math.round(parsed.data.taxRate * 1000) / 1000, isActive: !id || formData.get("isActive") === "on" };
  const old = id ? await db.deliveryAddress.findFirst({ where: { id, companyId } }) : null;
  if (id && !old) return back(path, { error: "Address not found." });
  try {
    if (old) await db.deliveryAddress.update({ where: { id }, data }); else await db.deliveryAddress.create({ data: { ...data, tenantId: user.tenantId, companyId } });
  } catch (e) {
    if (isUniqueError(e)) return back(path, { error: `There is already an address with the name "${data.name}".` });
    throw e;
  }
  // The usual address is the one under Company details, so that every place in the app uses the same.
  const was = old && company.defaultShipTo === shipToOf(old);
  const usual = formData.get("usual") === "on" && data.isActive;
  if (usual || was) await db.company.update({ where: { id: companyId }, data: { defaultShipTo: usual ? shipToOf(data) : null } });
  // Every company in the USA needs this choice for lines without tax.
  await db.taxCode.createMany({ data: DEFAULT_TAX_CODES.US.map((t) => ({ ...t, tenantId: user.tenantId, companyId })), skipDuplicates: true });
  await audit({ tenantId: user.tenantId, userId: user.id, action: old ? "delivery_address.updated" : "delivery_address.created", entityType: "Company", entityId: companyId, details: { name: data.name, taxRate: data.taxRate, isActive: data.isActive } });
  revalidatePath(path);
  back(path, { saved: data.name });
}

const newUserSchema = z.object({
  companyId: z.string().min(1),
  name: z.string().trim().min(2, "Name is required").max(100),
  email: z.email("Email address is not valid").trim().toLowerCase(),
  roleId: z.string().min(1, "Choose a role"),
  department: z.string().trim().max(100),
  password: z.string().min(10, "Temporary password must be at least 10 characters"),
});

function deptName(fd: FormData) {
  const v = String(fd.get("department") ?? "").trim();
  return v === "__new" ? String(fd.get("departmentNew") ?? "").trim() : v;
}

async function departmentId(companyId: string, tenantId: string, name: string) {
  if (!name) return null;
  const d = await db.department.upsert({ where: { companyId_name: { companyId, name } }, create: { companyId, tenantId, name }, update: {} });
  return d.id;
}

// The own manager (approves expenses) and the employee number (for the accounts). A manager must be another active colleague.
async function personFields(fd: FormData, tenantId: string, userId?: string) {
  if (!fd.has("managerId")) return {};
  const managerId = String(fd.get("managerId") ?? "") || null;
  if (managerId && (managerId === userId || !(await db.user.count({ where: { id: managerId, tenantId, isActive: true } })))) return null;
  return { managerId, employeeNumber: String(fd.get("employeeNumber") ?? "").trim().slice(0, 40) || null };
}

export type UserFormState = { error?: string; message?: string; password?: string };

export async function addUser(_prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const admin = await requireAdmin();
  const parsed = newUserSchema.safeParse({ ...Object.fromEntries(["companyId", "name", "email", "roleId", "password"].map((k) => [k, String(formData.get(k) ?? "")])), department: deptName(formData) });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;
  if (!admin.memberships.some((m) => m.companyId === d.companyId)) return { error: "Company not found." };
  const role = await db.role.findFirst({ where: { id: d.roleId, tenantId: admin.tenantId } });
  if (!role) return { error: "Choose a role." };
  if (await db.user.count({ where: { email: d.email } })) return { error: `${d.email} already has an account.` };
  const full = await seatError(admin.tenant);
  if (full) return { error: full };
  const person = await personFields(formData, admin.tenantId);
  if (!person) return { error: "Choose an active colleague as own manager." };
  const user = await db.user.create({ data: { ...person, tenantId: admin.tenantId, name: d.name, email: d.email, passwordHash: await hashPassword(d.password) } });
  await db.membership.create({
    data: { tenantId: admin.tenantId, userId: user.id, companyId: d.companyId, roleId: d.roleId, departmentId: await departmentId(d.companyId, admin.tenantId, d.department) },
  });
  await audit({ tenantId: admin.tenantId, userId: admin.id, action: "user.created", entityType: "User", entityId: user.id, details: { email: d.email } });
  revalidatePath("/settings/users");
  const company = await db.company.findUnique({ where: { id: d.companyId }, select: { name: true } });
  const msOnly = passwordsOff(admin.tenant) && !role.permissions.includes("admin.settings");
  const emailed = await sendMail({
    to: d.email,
    subject: `${nameCase(admin.name)} invited you to ${company?.name ?? "your company"}'s purchasing system`,
    lines: [
      `Hello ${nameCase(d.name)},`,
      ...(msOnly
        ? [`${nameCase(admin.name)} created an account for you. Click "Sign in with Microsoft" and use your work account ${d.email}.`]
        : [`${nameCase(admin.name)} created an account for you. Sign in with your email ${d.email} and this temporary password:`, d.password]),
      `Your role: ${role.name}. You see the parts of the app that this role needs.`,
      ...(msOnly ? [] : ["After signing in, please choose your own password under My account (click your name at the top right)."]),
    ],
    button: { label: "Sign in", url: `${APP_URL}/login` },
    replyTo: admin.email,
  });
  if (msOnly) return { message: `${nameCase(d.name)} added. ${emailed ? "We emailed them how to sign in" : `Email is not set up, so send them ${APP_URL}/login. They sign in`} with Microsoft, using ${d.email}.` };
  return {
    message: emailed
      ? `${nameCase(d.name)} added. We emailed them the sign-in link and this temporary password:`
      : `${nameCase(d.name)} added. Email is not set up, so send them ${APP_URL}/login, their email ${d.email} and this temporary password:`,
    password: d.password,
  };
}

export async function resetUserPassword(_prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const user = await db.user.findFirst({ where: { id: userId, tenantId: admin.tenantId }, include: { memberships: { include: { role: true } } } });
  if (!user) return { error: "User not found." };
  if (passwordsOff(admin.tenant) && !user.memberships.some((m) => m.role.permissions.includes("admin.settings"))) return { error: `${nameCase(user.name)} signs in with Microsoft and needs no password here.` };
  if (user.id === admin.id) return { error: "Change your own password under My account." };
  if (isPlatformAdmin(user)) return { error: "The platform owner changes their own password under My account." };
  const { randomBytes } = await import("node:crypto");
  const password = randomBytes(9).toString("base64url");
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } }),
    db.session.deleteMany({ where: { userId: user.id } }),
  ]);
  await audit({ tenantId: admin.tenantId, userId: admin.id, action: "user.password_reset", entityType: "User", entityId: user.id, details: { email: user.email } });
  const emailed = await sendMail({
    to: user.email,
    subject: "Your password was reset",
    lines: [`Hello ${nameCase(user.name)},`, `Your password was reset. Sign in with your email ${user.email} and this temporary password:`, password, "Then choose your own password under My account."],
    button: { label: "Sign in", url: `${APP_URL}/login` },
    replyTo: admin.email,
  });
  return { message: emailed ? `We emailed ${user.email} this new temporary password:` : `New temporary password for ${user.email}:`, password };
}

export async function updateMembership(formData: FormData) {
  const admin = await requireAdmin();
  const path = "/settings/users";
  const id = String(formData.get("membershipId") ?? "");
  const m = await db.membership.findFirst({ where: { id, tenantId: admin.tenantId }, include: { user: true, role: true } });
  if (!m || !admin.memberships.some((x) => x.companyId === m.companyId)) return back(path, { error: "User not found." });
  const roleId = String(formData.get("roleId") ?? "");
  const role = await db.role.findFirst({ where: { id: roleId, tenantId: admin.tenantId } });
  if (!role) return back(path, { error: "Choose a role." });
  const isActive = formData.get("isActive") === "on";
  if (m.userId === admin.id && (!isActive || role.key !== "admin")) return back(path, { error: "You cannot remove your own admin access or deactivate yourself." });
  if (m.userId !== admin.id && isPlatformAdmin(m.user)) return back(path, { error: "The platform owner's account cannot be changed here." });
  if (isActive && !m.user.isActive) {
    const full = await seatError(admin.tenant);
    if (full) return back(path, { error: full });
  }
  const person = await personFields(formData, admin.tenantId, m.userId);
  if (!person) return back(path, { error: "Choose another active colleague as own manager." });
  await db.$transaction([
    db.membership.update({ where: { id }, data: { roleId, departmentId: await departmentId(m.companyId, admin.tenantId, deptName(formData).slice(0, 100)) } }),
    db.user.update({ where: { id: m.userId }, data: { isActive, ...person } }),
    ...(isActive ? [] : [db.session.deleteMany({ where: { userId: m.userId } })]),
  ]);
  await audit({ tenantId: admin.tenantId, userId: admin.id, action: "user.updated", entityType: "User", entityId: m.userId, details: { role: role.key, isActive } });
  revalidatePath(path);
  back(path, { saved: m.user.name });
}

const ruleSchema = z.object({
  companyId: z.string().min(1),
  docType: z.enum(["PURCHASE_ORDER", "CONTRACT", "EXPENSE"]),
  name: z.string().trim().min(2, "Give the rule a name").max(100),
  minAmount: z.union([z.literal(""), z.coerce.number({ message: "Amount must be a number" }).min(0)]).transform((v) => (v === "" ? 0 : v)),
  maxAmount: z.union([z.literal(""), z.coerce.number().min(0)]).transform((v) => (v === "" ? null : v)),
  categoryId: z.string().transform((v) => v || null),
  departmentId: z.string().transform((v) => v || null),
  steps: z.array(z.object({
    approverType: z.enum(["ROLE", "USER", "MANAGER"]),
    roleId: z.string().nullable().optional(),
    userId: z.string().nullable().optional(),
    mode: z.enum(["ANY", "ALL"]).default("ANY"),
  })).min(1, "Add at least one approver step").max(10),
});

export async function saveRule(formData: FormData) {
  const admin = await requireAdmin();
  const path = "/settings/approvals";
  let steps: unknown = [];
  try { steps = JSON.parse(String(formData.get("steps") ?? "[]")); } catch { /* handled below */ }
  const parsed = ruleSchema.safeParse({ ...Object.fromEntries(["companyId", "docType", "name", "minAmount", "maxAmount", "categoryId", "departmentId"].map((k) => [k, String(formData.get(k) ?? "")])), steps });
  if (!parsed.success) return back(path, { error: parsed.error.issues[0].message });
  const r = parsed.data;
  if (!admin.memberships.some((m) => m.companyId === r.companyId)) return back(path, { error: "Company not found." });
  if (r.maxAmount !== null && r.maxAmount <= r.minAmount) return back(path, { error: "The upper amount must be higher than the lower amount." });
  const [roles, members] = await Promise.all([
    db.role.findMany({ where: { tenantId: admin.tenantId }, select: { id: true } }),
    db.membership.findMany({ where: { companyId: r.companyId }, select: { userId: true } }),
  ]);
  for (const s of r.steps) {
    if (s.approverType === "MANAGER" && r.docType !== "EXPENSE") return back(path, { error: "Own manager can only approve expenses and trips." });
    if (s.approverType === "ROLE" && !roles.some((x) => x.id === s.roleId)) return back(path, { error: "Choose a role for every step." });
    if (s.approverType === "USER" && !members.some((x) => x.userId === s.userId)) return back(path, { error: "Choose a person for every step." });
  }
  const id = String(formData.get("id") ?? "");
  const data = {
    companyId: r.companyId, docType: r.docType, name: r.name, minAmount: r.minAmount, maxAmount: r.maxAmount,
    categoryId: r.categoryId, departmentId: r.departmentId,
    isActive: id ? formData.get("isActive") === "on" : true,
  };
  const stepRows = r.steps.map((s, i) => ({
    stepNo: i + 1, approverType: s.approverType, mode: s.approverType === "ROLE" ? s.mode : ("ANY" as const),
    roleId: s.approverType === "ROLE" ? s.roleId ?? null : null, userId: s.approverType === "USER" ? s.userId ?? null : null,
  }));
  if (id) {
    const existing = await db.approvalRule.findFirst({ where: { id, tenantId: admin.tenantId } });
    if (!existing) return back(path, { error: "Rule not found." });
    await db.$transaction([
      db.approvalRuleStep.deleteMany({ where: { ruleId: id } }),
      db.approvalRule.update({ where: { id }, data: { ...data, steps: { create: stepRows } } }),
    ]);
  } else {
    await db.approvalRule.create({ data: { ...data, tenantId: admin.tenantId, steps: { create: stepRows } } });
  }
  await audit({ tenantId: admin.tenantId, userId: admin.id, action: id ? "approval_rule.updated" : "approval_rule.created", entityType: "ApprovalRule", details: { name: r.name, minAmount: r.minAmount, maxAmount: r.maxAmount } });
  revalidatePath(path);
  redirect(`${path}?type=${r.docType}&saved=${encodeURIComponent(r.name)}`);
}

export async function deleteRule(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const rule = await db.approvalRule.findFirst({ where: { id, tenantId: admin.tenantId } });
  if (rule) {
    await db.approvalRule.delete({ where: { id } });
    await audit({ tenantId: admin.tenantId, userId: admin.id, action: "approval_rule.deleted", entityType: "ApprovalRule", details: { name: rule.name } });
  }
  revalidatePath("/settings/approvals");
  redirect(`/settings/approvals?type=${rule?.docType ?? "PURCHASE_ORDER"}`);
}

export async function sendTestEmail() {
  const admin = await requireAdmin();
  const ok = await sendMail({
    to: admin.email, subject: "Test email from your purchasing system",
    lines: [`Hello ${nameCase(admin.name)},`, "Email sending works. Invites, approval requests and purchase orders will be emailed from now on."],
    button: { label: "Open the app", url: `${APP_URL}/dashboard` },
  });
  redirect(`/settings?mail=${ok ? "ok" : "fail"}`);
}

// ---------- Contracts settings ----------

export async function addSuggestedCategories() {
  const user = await requireAdmin();
  const { SUGGESTED_CATEGORIES } = await import("@/lib/contracts");
  const existing = await db.category.findMany({ where: { tenantId: user.tenantId }, select: { code: true, name: true } });
  const names = new Set(existing.map((c) => c.name.toLowerCase()));
  const codes = new Set(existing.map((c) => c.code));
  let code = 100;
  const data = [];
  for (const name of SUGGESTED_CATEGORIES) {
    if (names.has(name.toLowerCase())) continue;
    while (codes.has(String(code))) code += 10;
    codes.add(String(code));
    data.push({ tenantId: user.tenantId, code: String(code), name, kind: name === "Raw material" || name === "Label" ? ("DIRECT" as const) : ("INDIRECT" as const) });
  }
  if (data.length) await db.category.createMany({ data });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "category.suggested_added", entityType: "Category", details: { count: data.length } });
  revalidatePath("/settings/categories");
  back("/settings/categories", { saved: `${data.length} suggested categories` });
}

export async function saveContractType(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/contract-types";
  const name = String(formData.get("name") ?? "").trim().slice(0, 100);
  if (name.length < 2) return back(path, { error: "Type name is required." });
  const id = String(formData.get("id") ?? "");
  try {
    if (id) await db.contractType.updateMany({ where: { id, tenantId: user.tenantId }, data: { name, isActive: formData.get("isActive") === "on" } });
    else await db.contractType.create({ data: { tenantId: user.tenantId, name, sortOrder: 100 } });
  } catch (e) {
    if (isUniqueError(e)) return back(path, { error: `"${name}" already exists.` });
    throw e;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "contract_type.updated" : "contract_type.created", entityType: "ContractType", details: { name } });
  revalidatePath(path);
  back(path, { saved: name });
}

export async function saveContractTemplate(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/contract-types";
  const name = String(formData.get("name") ?? "").trim().slice(0, 150);
  const body = String(formData.get("body") ?? "").trim().slice(0, 200_000);
  const typeId = String(formData.get("typeId") ?? "") || null;
  if (name.length < 2 || body.length < 10) return back(path, { error: "A template needs a name and its text." });
  if (typeId && !(await db.contractType.count({ where: { id: typeId, tenantId: user.tenantId } }))) return back(path, { error: "Contract type not found." });
  const id = String(formData.get("id") ?? "");
  const { termsFromBody } = await import("@/lib/contracts");
  if (id) {
    const old = await db.contractTemplate.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!old) return back(path, { error: "Template not found." });
    if (formData.get("delete") === "on") await db.contractTemplate.update({ where: { id }, data: { isActive: false } });
    else await db.contractTemplate.update({ where: { id }, data: { name, body, typeId, terms: termsFromBody(body, old.terms) } });
  } else {
    await db.contractTemplate.create({ data: { tenantId: user.tenantId, name, body, typeId, terms: termsFromBody(body, []) } });
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "contract_template.updated" : "contract_template.created", entityType: "ContractTemplate", details: { name } });
  revalidatePath(path);
  back(path, { saved: name });
}

// Admin uploads a Word file as a template: its text becomes the template body.
export async function importContractTemplate(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/contract-types";
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return back(path, { error: "Choose a Word (.docx) or text file." });
  if (file.size > 10 * 1024 * 1024) return back(path, { error: "The file is larger than 10 MB." });
  const { textFromFile } = await import("@/lib/contract-files");
  const text = await textFromFile(file.name, Buffer.from(await file.arrayBuffer())).catch(() => null);
  if (!text) return back(path, { error: "Could not read text from this file. Use a Word .docx or .txt file (PDF cannot be used as a template)." });
  const typeId = String(formData.get("typeId") ?? "") || null;
  const name = String(formData.get("name") ?? "").trim() || file.name.replace(/\.[^.]+$/, "");
  const { termsFromBody } = await import("@/lib/contracts");
  await db.contractTemplate.create({ data: { tenantId: user.tenantId, name: name.slice(0, 150), body: text, typeId, terms: termsFromBody(text, []) } });
  revalidatePath(path);
  back(path, { saved: name });
}

// Admin sets how each {Term} of a template is filled in: type, help text, required, choices.
export async function saveTemplateTerms(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/contract-types";
  const { termsFromBody, TERM_TYPES } = await import("@/lib/contracts");
  const tpl = await db.contractTemplate.findFirst({ where: { id: String(formData.get("id") ?? ""), tenantId: user.tenantId } });
  if (!tpl) return back(path, { error: "Template not found." });
  const terms = termsFromBody(tpl.body, []).map((t, i) => {
    const type = String(formData.get(`type_${i}`) ?? "text");
    const options = String(formData.get(`options_${i}`) ?? "").split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 50);
    return {
      label: t.label, type: (type in TERM_TYPES ? type : "text") as keyof typeof TERM_TYPES,
      help: String(formData.get(`help_${i}`) ?? "").trim().slice(0, 300) || undefined,
      required: formData.get(`required_${i}`) === "on", options: options.length ? options : undefined,
    };
  });
  if (terms.some((t) => t.type === "list" && !t.options)) return back(path, { error: "A choice list needs its choices, separated by commas." });
  await db.contractTemplate.update({ where: { id: tpl.id }, data: { terms } });
  revalidatePath(path);
  back(path, { saved: `Terms of ${tpl.name}` });
}

// ---- Clause library ----
export async function saveClause(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/clauses";
  const { recomposeTemplates } = await import("@/lib/clauses");
  const id = String(formData.get("id") ?? "");
  const title = String(formData.get("title") ?? "").trim().slice(0, 150);
  const body = String(formData.get("body") ?? "").trim().slice(0, 50_000);
  const sortOrder = Math.round(Number(formData.get("sortOrder") ?? 0)) || 0;
  if (title.length < 2) return back(path, { error: "A clause needs a title." });
  if (id) {
    const old = await db.contractClause.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!old) return back(path, { error: "Clause not found." });
    await db.contractClause.update({ where: { id }, data: { title, body, sortOrder, isActive: formData.get("isActive") === "on" } });
  } else {
    const max = await db.contractClause.aggregate({ where: { tenantId: user.tenantId }, _max: { sortOrder: true } });
    await db.contractClause.create({ data: { tenantId: user.tenantId, title, body, sortOrder: sortOrder || (max._max.sortOrder ?? 0) + 10 } });
  }
  await recomposeTemplates(user.tenantId);
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "contract_clause.updated" : "contract_clause.created", entityType: "ContractClause", details: { title } });
  revalidatePath(path); revalidatePath("/settings/contract-types");
  back(path, { saved: title });
}

// A template built from clauses of the library (in the order given).
export async function saveClauseTemplate(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/contract-types";
  const { getClauses, recomposeTemplates } = await import("@/lib/clauses");
  const name = String(formData.get("name") ?? "").trim().slice(0, 150);
  const typeId = String(formData.get("typeId") ?? "") || null;
  const intro = String(formData.get("intro") ?? "").trim().slice(0, 10_000) || null;
  if (name.length < 2) return back(path, { error: "Give the template a name." });
  if (typeId && !(await db.contractType.count({ where: { id: typeId, tenantId: user.tenantId } }))) return back(path, { error: "Contract type not found." });
  const clauses = await getClauses(user.tenantId);
  const chosen = clauses.filter((c) => formData.get(`clause_${c.id}`) === "on")
    .map((c) => ({ id: c.id, order: Number(formData.get(`order_${c.id}`)) || c.sortOrder }))
    .sort((a, b) => a.order - b.order).map((c) => c.id);
  if (!chosen.length) return back(path, { error: "Tick at least one clause." });
  const id = String(formData.get("id") ?? "");
  let tplId = id;
  if (id) {
    const old = await db.contractTemplate.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!old) return back(path, { error: "Template not found." });
    if (formData.get("delete") === "on") { await db.contractTemplate.update({ where: { id }, data: { isActive: false } }); revalidatePath(path); return back(path, { saved: `${name} removed` }); }
    await db.contractTemplate.update({ where: { id }, data: { name, typeId, intro, clauseIds: chosen } });
  } else {
    tplId = (await db.contractTemplate.create({ data: { tenantId: user.tenantId, name, typeId, intro, clauseIds: chosen, body: "" } })).id;
  }
  await recomposeTemplates(user.tenantId, tplId);
  await audit({ tenantId: user.tenantId, userId: user.id, action: id ? "contract_template.updated" : "contract_template.created", entityType: "ContractTemplate", details: { name, clauses: chosen.length } });
  revalidatePath(path);
  back(path, { saved: name });
}

// ---------- GL accounts and cost centres ----------

const codeSchema = z.object({
  code: z.string().trim().min(1, "Code is required").max(20, "Code is at most 20 characters"),
  name: z.string().trim().min(1, "Name is required").max(100, "Name is at most 100 characters"),
});
type CodeRow = z.infer<typeof codeSchema>;
const CODES = {
  gl: {
    label: "GL account",
    all: (companyId: string) => db.glAccount.findMany({ where: { companyId } }),
    create: (tenantId: string, companyId: string, rows: CodeRow[]) => db.glAccount.createMany({ data: rows.map((r) => ({ ...r, tenantId, companyId })) }),
    update: (companyId: string, id: string, data: Partial<CodeRow> & { isActive?: boolean }) => db.glAccount.updateMany({ where: { id, companyId }, data }),
  },
  cc: {
    label: "cost centre",
    all: (companyId: string) => db.costCentre.findMany({ where: { companyId } }),
    create: (tenantId: string, companyId: string, rows: CodeRow[]) => db.costCentre.createMany({ data: rows.map((r) => ({ ...r, tenantId, companyId })) }),
    update: (companyId: string, id: string, data: Partial<CodeRow> & { isActive?: boolean }) => db.costCentre.updateMany({ where: { id, companyId }, data }),
  },
};

export async function codeAction(formData: FormData) {
  const user = await requireAdmin();
  const companyId = String(formData.get("companyId") ?? "");
  const list = formData.get("list") === "cc" ? "cc" : "gl";
  const back = (msg: Record<string, string>) => { revalidatePath("/settings/codes"); redirect(`/settings/codes?${new URLSearchParams({ company: companyId, list, ...msg })}`); };
  if (!user.memberships.some((m) => m.companyId === companyId)) return back({ error: "Company not found." });
  const kind = CODES[list], op = String(formData.get("op") ?? "");
  const log = (action: string, details: Record<string, string | number | boolean>) => audit({ tenantId: user.tenantId, userId: user.id, action, entityType: list === "gl" ? "GlAccount" : "CostCentre", details });

  if (op === "required") {
    const required = formData.get("required") === "on";
    await db.company.update({ where: { id: companyId }, data: list === "gl" ? { glRequired: required } : { costCentreRequired: required } });
    await log("codes.required_changed", { list, required });
    return back({ saved: "the setting" });
  }
  if (op === "upload") {
    const file = formData.get("file");
    if (!(file instanceof File) || !file.size) return back({ error: "Choose an Excel or CSV file." });
    if (file.size > 2 * 1024 * 1024) return back({ error: "The file is larger than 2 MB." });
    if (!/\.(xlsx|csv|txt)$/i.test(file.name)) return back({ error: "Please use an .xlsx or .csv file. In Excel choose File → Save as." });
    let sheet: string[][];
    try { sheet = await readSheet(file); } catch { return back({ error: "The file could not be read. Save it again as .xlsx or .csv." }); }
    const rows = new Map<string, CodeRow>();
    for (const [i, r] of sheet.entries()) {
      const code = (r[0] ?? "").trim(), name = (r[1] ?? "").trim();
      if (!code && !name) continue;
      if (i === 0 && !/\d/.test(code)) continue; // the heading row
      const p = codeSchema.safeParse({ code, name: name || code });
      if (!p.success) return back({ error: `Row ${i + 1}: ${p.error.issues[0].message}. Nothing was saved.` });
      rows.set(p.data.code.toLowerCase(), p.data);
    }
    if (!rows.size) return back({ error: "No codes found. Put the code in the first column and the name in the second." });
    if (rows.size > 5000) return back({ error: "Please upload at most 5,000 codes." });
    const existing = new Map((await kind.all(companyId)).map((x) => [x.code.toLowerCase(), x]));
    const fresh = [...rows].filter(([k]) => !existing.has(k)).map(([, v]) => v);
    const renamed = [...rows].filter(([k, v]) => existing.has(k) && existing.get(k)!.name !== v.name);
    if (fresh.length) await kind.create(user.tenantId, companyId, fresh);
    for (const [k, v] of renamed) await kind.update(companyId, existing.get(k)!.id, { name: v.name });
    await log("codes.uploaded", { added: fresh.length, renamed: renamed.length });
    return back({ saved: `${fresh.length} new and ${renamed.length} renamed` });
  }
  const parsed = codeSchema.safeParse({ code: formData.get("code"), name: formData.get("name") });
  if (!parsed.success) return back({ error: parsed.error.issues[0].message });
  const id = String(formData.get("id") ?? "");
  try {
    if (id) await kind.update(companyId, id, { ...parsed.data, isActive: formData.get("isActive") === "on" });
    else await kind.create(user.tenantId, companyId, [parsed.data]);
  } catch (e) {
    if (isUniqueError(e)) return back({ error: `Code "${parsed.data.code}" is already used.` });
    throw e;
  }
  await log(id ? "codes.updated" : "codes.created", parsed.data);
  return back({ saved: parsed.data.code });
}

// ---------- Spend analysis ----------

export async function saveSpendSettings(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/spend";
  const bands = [...new Set(formData.getAll("band").map((v) => Number(v)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 2_000_000_000).map(Math.round))].sort((a, b) => a - b);
  if (!bands.length) return back(path, { error: "Enter at least one limit for the supplier size groups." });
  const known = new Set(ALL_COUNTRIES.map((c) => c.code));
  const lowCostCountries = formData.getAll("country").map(String).filter((c) => known.has(c));
  const spendCurrency = CURRENCIES.find((c) => c.code === formData.get("spendCurrency"))?.code ?? null;
  const pct = (name: string) => Number(formData.get(name));
  const contractSavingPct = pct("contractSavingPct"), bundleSavingPct = pct("bundleSavingPct");
  if ([contractSavingPct, bundleSavingPct].some((n) => !(n >= 0 && n <= 50))) return back(path, { error: "The estimates for savings must be between 0 and 50 %." });
  await db.tenant.update({ where: { id: user.tenantId }, data: { spendBands: bands, lowCostCountries, spendCurrency, contractSavingPct, bundleSavingPct } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "spend.settings_changed", entityType: "Tenant", details: { bands, lowCostCountries, spendCurrency, contractSavingPct, bundleSavingPct } });
  revalidatePath(path);
  revalidatePath("/spend", "layout");
  back(path, { saved: "the settings" });
}

// Small requests of employees go to the buyer without the manager. Empty or 0 = off.
export async function saveRequestLimit(formData: FormData) {
  const user = await requireAdmin(), path = "/settings/catalog", companyId = String(formData.get("companyId") ?? "");
  const limit = formData.get("on") ? Number(String(formData.get("limit") ?? "").replace(",", ".")) : 0;
  if (!hasPermission(user, "admin.settings", companyId)) return back(path, { error: "Choose a company." });
  if (formData.get("on") && !(limit > 0 && limit < 1e9)) return back(path, { error: "Enter an amount above 0." });
  await db.company.updateMany({ where: { id: companyId, tenantId: user.tenantId }, data: { requestDirectLimit: Math.round(limit * 100) / 100 } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "catalog.settings_changed", entityType: "Company", entityId: companyId, details: { requestDirectLimit: limit } });
  revalidatePath(path);
  back(path, { saved: "the settings" });
}

export async function saveCatalogSettings(formData: FormData) {
  const user = await requireAdmin(), path = "/settings/catalog", catalogChangePct = Number(formData.get("pct"));
  if (!(catalogChangePct >= 0.1 && catalogChangePct <= 100)) return back(path, { error: "Enter a percentage from 0.1 to 100." });
  await db.tenant.update({ where: { id: user.tenantId }, data: { catalogChangePct } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "catalog.settings_changed", entityType: "Tenant", details: { catalogChangePct } });
  revalidatePath(path);
  back(path, { saved: "the settings" });
}
