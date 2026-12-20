"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";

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
});

export async function saveCategory(formData: FormData) {
  const user = await requireAdmin();
  const path = "/settings/categories";
  const parsed = categorySchema.safeParse({ code: formData.get("code"), name: formData.get("name") });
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
});

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];

export async function saveCompany(formData: FormData) {
  const user = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const path = `/settings/company?company=${id}`;
  if (!user.memberships.some((m) => m.companyId === id)) return back("/settings/company", { error: "Company not found." });
  const raw = Object.fromEntries(Object.keys(companySchema.shape).map((k) => [k, String(formData.get(k) ?? "")]));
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
  await audit({ tenantId: user.tenantId, userId: user.id, action: "company.updated", entityType: "Company", entityId: id, details: { name: parsed.data.name, poApprovalLimit: parsed.data.poApprovalLimit } });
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
