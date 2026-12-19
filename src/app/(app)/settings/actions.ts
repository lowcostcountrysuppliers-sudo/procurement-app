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
