"use server";

import { redirect } from "next/navigation";
import { requireUser, verifyPassword, hashPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";

export async function changePassword(formData: FormData) {
  const user = await requireUser();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  if (next.length < 10) redirect("/account?error=" + encodeURIComponent("The new password must be at least 10 characters."));
  if (!user.passwordHash || !(await verifyPassword(user.passwordHash, current))) redirect("/account?error=" + encodeURIComponent("Your current password is not correct."));
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "user.password_changed", entityType: "User", entityId: user.id });
  redirect("/account?saved=1");
}
