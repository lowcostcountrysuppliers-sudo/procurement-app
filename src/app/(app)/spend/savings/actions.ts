"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { hasPermission, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canManageSpend, spendCompanyIds } from "@/lib/spend";
import { STEP_LABEL, allSavingsCompanyIds, canEditSaving, isAuto, savingsWhere } from "@/lib/savings";
import { spendCurrencyOf } from "@/lib/spend-parse";
import type { SavingStep, SavingType } from "@/generated/prisma/client";

async function requireManager() {
  const user = await requireUser();
  if (!canManageSpend(user)) redirect("/spend/savings");
  return user;
}
const go = (path: string, msg: Record<string, string> = {}): never => redirect(`${path}${Object.keys(msg).length ? `${path.includes("?") ? "&" : "?"}${new URLSearchParams(msg)}` : ""}`);
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim() || null;
const MAX = 1e12;
const number = (fd: FormData, k: string) => { const v = text(fd, k); if (v === null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < MAX ? n : NaN; };
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v) && v >= "2000-01-01" && v < "2100-01-01";

async function editable(id: string) {
  const user = await requireManager();
  const saving = await db.saving.findFirst({ where: { AND: [{ id }, savingsWhere(user)] }, include: { _count: { select: { files: true } } } });
  if (!saving || !canEditSaving(user, saving)) redirect("/spend/savings");
  return { user, saving };
}

// Adds a saving, or changes one when the form has an id.
export async function saveSaving(formData: FormData) {
  const id = text(formData, "id"), old = id ? await editable(id) : null, user = old?.user ?? (await requireManager()), admin = hasPermission(user, "admin.settings");
  const path = id ? `/spend/savings/${id}` : String(formData.get("back") ?? "").startsWith("?") ? `/spend/savings/new${formData.get("back")}` : "/spend/savings/new", fail = (error: string) => go(path, { error });
  const title = text(formData, "title");
  if (!title) return fail("Give the saving a name.");
  const type = (["REDUCTION", "AVOIDANCE", "CASH"] as SavingType[]).find((t) => t === formData.get("type")) ?? "REDUCTION";
  const [oldPrice, newPrice, yearlyQty, typed, achieved] = ["oldPrice", "newPrice", "yearlyQty", "expected", "achieved"].map((k) => number(formData, k));
  if ([oldPrice, newPrice, yearlyQty, typed, achieved].some((n) => Number.isNaN(n))) return fail("Prices, quantity and amounts must be numbers of 0 or more.");
  const cash = type === "CASH", priced = !cash && oldPrice !== null && newPrice !== null;
  if (priced && newPrice! >= oldPrice!) return fail(type === "AVOIDANCE" ? "The agreed price must be lower than the price the supplier asked for." : "The new price must be lower than the old price.");
  const start = text(formData, "startsOn");
  if (start && !isDay(start)) return fail("Enter a valid start date.");
  const [supplierId, categoryId, companyId, ownerId] = ["supplierId", "categoryId", "companyId", "ownerId"].map((k) => text(formData, k)), t = user.tenantId;
  const currencyCode = String(formData.get("currencyCode") ?? "");
  const [supplier, category, currency, owner] = await Promise.all([
    supplierId ? db.supplier.findFirst({ where: { id: supplierId, tenantId: t }, select: { id: true } }) : null,
    categoryId ? db.category.findFirst({ where: { id: categoryId, tenantId: t }, select: { id: true } }) : null,
    db.currency.findUnique({ where: { code: currencyCode } }),
    admin && ownerId ? db.user.findFirst({ where: { id: ownerId, tenantId: t, OR: [{ id: old?.saving.ownerId ?? "" }, { isActive: true, memberships: { some: { role: { permissions: { has: "supplier.manage" } } } } }] }, select: { id: true } }) : null,
  ]);
  if (!currency) return fail("Choose a currency.");
  if (admin && ownerId && !owner) return fail("Choose who works on this saving.");
  const expected = typed ?? (priced && yearlyQty !== null ? (oldPrice! - newPrice!) * yearlyQty : 0);
  if (expected >= MAX) return fail("The expected saving is too large. Check the prices and the quantity.");
  const own = spendCompanyIds(user), chosen = companyId && own.includes(companyId) ? companyId : own[0];
  const data = {
    title: title.slice(0, 200), type, supplierId: supplier?.id ?? null, categoryId: category?.id ?? null, itemNo: cash ? null : text(formData, "itemNo")?.slice(0, 100) ?? null, currencyCode,
    oldPrice: cash ? null : oldPrice, newPrice: cash ? null : newPrice, yearlyQty: cash ? null : yearlyQty, expected: Math.round(expected * 100) / 100, startsOn: start ? new Date(`${start}T00:00:00Z`) : null,
    note: text(formData, "note")?.slice(0, 5000) ?? null, ownerId: owner?.id ?? old?.saving.ownerId ?? user.id,
  };
  if (old) {
    const next = { ...old.saving, ...data, achieved }, missing = blocker(old.saving.step, next, old.saving._count.files);
    if (missing) return fail(missing);
    await db.saving.update({ where: { id: id! }, data: { ...data, achieved } });
    await audit({ tenantId: t, userId: user.id, action: "saving.updated", entityType: "Saving", entityId: id!, details: { title, expected: data.expected, achieved } });
    revalidatePath("/spend", "layout");
    return go(path, { msg: "Saved." });
  }
  const sourceKey = text(formData, "sourceKey")?.slice(0, 300) ?? null;
  const same = sourceKey ? await db.saving.findFirst({ where: { tenantId: t, companyId: { in: own }, sourceKey, step: { not: "DROPPED" } }, include: { owner: { select: { name: true } } } }) : null;
  if (same) return go("/spend/opportunities", { error: `${same.owner.name} already has a project for this opportunity.` });
  const made = await db.saving.create({ data: { ...data, companyId: chosen, tenantId: t, createdById: user.id, sourceKey, step: sourceKey ? "IN_PROGRESS" : "IDEA" } });
  await audit({ tenantId: t, userId: user.id, action: "saving.created", entityType: "Saving", entityId: made.id, details: { title, expected: data.expected } });
  revalidatePath("/spend", "layout");
  return go(`/spend/savings/${made.id}`, { msg: sourceKey ? "The project is started. Move it to Agreed when the supplier has agreed." : "Saved as an idea." });
}

// What is still missing for a step, in words for the user.
function blocker(step: SavingStep, s: { type: SavingType; itemNo: string | null; oldPrice: unknown; newPrice: unknown; achieved: unknown; expected: unknown; startsOn: Date | null; note: string | null }, files: number) {
  if (step !== "AGREED" && step !== "DONE") return null;
  if (!s.startsOn) return "Enter the date from which the new price or agreement is valid.";
  if (!(Number(s.expected) > 0)) return "Enter the expected saving, or both prices and the yearly quantity.";
  if (step === "DONE" && !isAuto(s)) {
    if (s.achieved === null) return "Enter the achieved saving. The app can calculate it only with an item number and both prices.";
    if (!files && !s.note) return "Add a proof: a file, or a short explanation in the notes.";
  }
  return null;
}

export async function moveSaving(formData: FormData) {
  const { user, saving } = await editable(String(formData.get("id") ?? "")), path = `/spend/savings/${saving.id}`;
  const step = (Object.keys(STEP_LABEL) as SavingStep[]).find((x) => x === formData.get("step"));
  if (!step || step === saving.step) return go(path);
  const missing = blocker(step, saving, saving._count.files);
  if (missing) return go(path, { error: missing });
  await db.saving.update({ where: { id: saving.id }, data: { step } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "saving.step", entityType: "Saving", entityId: saving.id, details: { title: saving.title, from: STEP_LABEL[saving.step], to: STEP_LABEL[step] } });
  revalidatePath("/spend", "layout");
  go(path, { msg: `Moved to ${STEP_LABEL[step]}.` });
}

export async function deleteSaving(formData: FormData) {
  const { user, saving } = await editable(String(formData.get("id") ?? ""));
  await db.saving.delete({ where: { id: saving.id } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "saving.deleted", entityType: "Saving", entityId: saving.id, details: { title: saving.title } });
  revalidatePath("/spend", "layout");
  go("/spend/savings", { msg: `${saving.title} is deleted.` });
}

export async function addProof(formData: FormData) {
  const { user, saving } = await editable(String(formData.get("id") ?? "")), path = `/spend/savings/${saving.id}`;
  const files = formData.getAll("files").filter((x): x is File => x instanceof File && x.size > 0);
  if (!files.length) return go(path, { error: "Choose a file." });
  const large = files.find((x) => x.size > 10 * 1024 * 1024);
  if (large) return go(path, { error: `${large.name} is larger than 10 MB.` });
  await db.savingFile.createMany({ data: await Promise.all(files.map(async (x) => ({ savingId: saving.id, fileName: x.name.slice(0, 200), mime: x.type || "application/octet-stream", size: x.size, data: new Uint8Array(await x.arrayBuffer()), uploadedById: user.id }))) });
  revalidatePath(path);
  go(path, { msg: files.length === 1 ? "The file is added." : `${files.length} files are added.` });
}

export async function removeProof(formData: FormData) {
  const { saving } = await editable(String(formData.get("id") ?? "")), path = `/spend/savings/${saving.id}`;
  if (blocker(saving.step, saving, saving._count.files - 1)) return go(path, { error: "This is the only proof of a finished saving. Add another file or a note first." });
  await db.savingFile.deleteMany({ where: { id: String(formData.get("fileId") ?? ""), savingId: saving.id } });
  revalidatePath(path);
  go(path, { msg: "The file is removed." });
}

// Yearly savings targets, set by the company admin. An empty field removes the target.
export async function saveTargets(formData: FormData) {
  const user = await requireUser(), year = Number(formData.get("year"));
  if (!hasPermission(user, "admin.settings") || !allSavingsCompanyIds(user).length || !canManageSpend(user)) redirect("/spend/kpis");
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return go("/spend/kpis", { error: "Choose a year." });
  const path = `/spend/kpis?year=${year}`;
  const company = await db.company.findFirst({ where: { tenantId: user.tenantId }, orderBy: { createdAt: "asc" }, select: { currencyCode: true } });
  const currencyCode = spendCurrencyOf(user.tenant.spendCurrency, company?.currencyCode ?? "EUR");
  const users = await db.user.findMany({ where: { tenantId: user.tenantId }, select: { id: true } });
  const wanted = users.filter((u) => formData.has(`target-${u.id}`)).map((u) => ({ userId: u.id, amount: number(formData, `target-${u.id}`) }));
  if (wanted.some((w) => Number.isNaN(w.amount))) return go(path, { error: "A target must be a number of 0 or more." });
  await db.$transaction(wanted.map(({ userId, amount }) => amount ? db.savingTarget.upsert({ where: { userId_year: { userId, year } }, create: { tenantId: user.tenantId, userId, year, amount, currencyCode }, update: { amount, currencyCode } }) : db.savingTarget.deleteMany({ where: { userId, year, tenantId: user.tenantId } })));
  await audit({ tenantId: user.tenantId, userId: user.id, action: "saving.targets_changed", entityType: "Tenant", details: { year, currencyCode, targets: Object.fromEntries(wanted.map((w) => [w.userId, w.amount])) } });
  revalidatePath("/spend", "layout");
  go(path, { msg: `The targets for ${year} are saved.` });
}
