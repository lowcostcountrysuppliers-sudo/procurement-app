"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import Papa from "papaparse";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { supplierSchema, nextSupplierNumbers, getPaymentTerms } from "@/lib/suppliers";

export type SupplierFormState = { error?: string; values?: Record<string, string> };

function readContacts(formData: FormData) {
  const names = formData.getAll("contact_name").map(String);
  const roles = formData.getAll("contact_role").map(String);
  const emails = formData.getAll("contact_email").map(String);
  const phones = formData.getAll("contact_phone").map(String);
  const primary = String(formData.get("contact_primary") ?? "0");
  return names
    .map((name, i) => ({
      name: name.trim(),
      role: roles[i]?.trim() || null,
      email: emails[i]?.trim().toLowerCase() || null,
      phone: phones[i]?.trim() || null,
      isPrimary: String(i) === primary,
    }))
    .filter((c) => c.name);
}

export async function saveSupplier(_prev: SupplierFormState, formData: FormData): Promise<SupplierFormState> {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.manage")) return { error: "You do not have permission to edit suppliers." };

  const raw = Object.fromEntries([...formData.entries()].filter(([k]) => !k.startsWith("contact_") && !k.startsWith("$")).map(([k, v]) => [k, String(v)]));
  const parsed = supplierSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values: raw };
  const data = parsed.data;

  if (data.paymentTermId) {
    const ok = await db.paymentTerm.count({ where: { id: data.paymentTermId, tenantId: user.tenantId } });
    if (!ok) return { error: "Choose a payment term from the list.", values: raw };
  }
  if (data.categoryId) {
    const ok = await db.category.count({ where: { id: data.categoryId, tenantId: user.tenantId } });
    if (!ok) return { error: "Choose a category from the list.", values: raw };
  }
  if (data.termsTemplateId && !(await db.termsTemplate.count({ where: { id: data.termsTemplateId, tenantId: user.tenantId } }))) {
    return { error: "Choose T&C from the list.", values: raw };
  }
  if (data.currencyCode && !(await db.currency.count({ where: { code: data.currencyCode } }))) {
    return { error: "Choose a currency from the list.", values: raw };
  }
  const contacts = readContacts(formData);
  const id = String(formData.get("id") ?? "");

  let supplierId: string;
  if (id) {
    const existing = await db.supplier.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!existing) return { error: "Supplier not found." };
    await db.$transaction([
      db.supplier.update({ where: { id }, data }),
      db.supplierContact.deleteMany({ where: { supplierId: id } }),
      db.supplierContact.createMany({ data: contacts.map((c) => ({ ...c, supplierId: id })) }),
    ]);
    supplierId = id;
    await audit({ tenantId: user.tenantId, userId: user.id, action: "supplier.updated", entityType: "Supplier", entityId: id, details: { number: existing.number, name: data.name } });
  } else {
    const [number] = await nextSupplierNumbers(user.tenantId, 1);
    const created = await db.supplier.create({
      data: { ...data, tenantId: user.tenantId, number, contacts: { create: contacts } },
    });
    supplierId = created.id;
    await audit({ tenantId: user.tenantId, userId: user.id, action: "supplier.created", entityType: "Supplier", entityId: created.id, details: { number, name: data.name } });
  }
  revalidatePath("/suppliers");
  redirect(`/suppliers/${supplierId}?saved=1`);
}

// Column headings accepted in the import file (case and spaces ignored).
const COLUMN_MAP: Record<string, string> = {
  name: "name", suppliername: "name", legalname: "name",
  tradingname: "tradingName", status: "status", category: "category", categorycode: "category",
  erpnumber: "erpNumber", erpsuppliernumber: "erpNumber", erpno: "erpNumber", vendornumber: "erpNumber",
  vatnumber: "vatNumber", vat: "vatNumber", taxnumber: "vatNumber",
  companyregno: "companyRegNo", registrationnumber: "companyRegNo",
  website: "website", email: "email", phone: "phone",
  address: "addressLine1", addressline1: "addressLine1", addressline2: "addressLine2",
  city: "city", postalcode: "postalCode", postcode: "postalCode", zip: "postalCode",
  country: "countryCode", countrycode: "countryCode", currency: "currencyCode", currencycode: "currencyCode",
  paymentterms: "paymentTerm", paymentterm: "paymentTerm",
  incoterm: "incoterm", incoterms: "incoterm", incotermplace: "incotermPlace",
  bankname: "bankName", iban: "iban", swift: "swiftBic", swiftbic: "swiftBic", bic: "swiftBic", bankaccountno: "bankAccountNo",
  notes: "notes", contactname: "contactName", contactemail: "contactEmail", contactphone: "contactPhone",
};

export type ImportState = { error?: string; created?: number; errors?: { row: number; message: string }[] };

export async function importSuppliers(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.manage")) return { error: "You do not have permission to import suppliers." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to upload." };
  if (file.size > 5 * 1024 * 1024) return { error: "The file is larger than 5 MB." };

  const text = (await file.text()).replace(/^\uFEFF/, "");
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    delimitersToGuess: [",", ";", "\t"],
    transformHeader: (h) => COLUMN_MAP[h.toLowerCase().replace(/[^a-z0-9]/g, "")] ?? h,
  });
  if (!result.meta.fields?.includes("name")) return { error: "The file needs a \"Name\" column. Download the template to see the columns." };
  if (result.data.length > 5000) return { error: "Please import at most 5,000 suppliers at a time." };

  const terms = await getPaymentTerms(user.tenantId);
  const categories = await db.category.findMany({ where: { tenantId: user.tenantId } });
  const currencies = new Set((await db.currency.findMany({ select: { code: true } })).map((c) => c.code));
  const existingNames = new Set(
    (await db.supplier.findMany({ where: { tenantId: user.tenantId }, select: { name: true } })).map((s) => s.name.toLowerCase()),
  );

  const errors: { row: number; message: string }[] = [];
  const rows: { data: ReturnType<typeof supplierSchema.parse>; contact?: { name: string; email: string | null; phone: string | null } }[] = [];
  result.data.forEach((r, i) => {
    const rowNo = i + 2; // row 1 is the heading
    const parsed = supplierSchema.safeParse({ ...r, status: (r.status || "ACTIVE").toUpperCase() });
    if (!parsed.success) return void errors.push({ row: rowNo, message: parsed.error.issues[0].message });
    const data = parsed.data;
    if (existingNames.has(data.name.toLowerCase())) return void errors.push({ row: rowNo, message: `"${data.name}" already exists` });
    if (data.currencyCode) {
      data.currencyCode = data.currencyCode.toUpperCase();
      if (!currencies.has(data.currencyCode)) return void errors.push({ row: rowNo, message: `Unknown currency "${data.currencyCode}"` });
    }
    const termText = (r.paymentTerm ?? "").trim().toLowerCase();
    if (termText) {
      const term = terms.find((t) => t.code.toLowerCase() === termText.replace(/\s/g, "") || t.name.toLowerCase() === termText);
      if (!term) return void errors.push({ row: rowNo, message: `Unknown payment term "${r.paymentTerm}" (use e.g. NET30)` });
      data.paymentTermId = term.id;
    }
    const catText = (r.category ?? "").trim().toLowerCase();
    if (catText) {
      const cat = categories.find((c) => c.code.toLowerCase() === catText || c.name.toLowerCase() === catText);
      if (!cat) return void errors.push({ row: rowNo, message: `Unknown category "${r.category}" (add it under Settings → Categories first)` });
      data.categoryId = cat.id;
    }
    existingNames.add(data.name.toLowerCase());
    const contactName = (r.contactName ?? "").trim();
    rows.push({
      data,
      contact: contactName ? { name: contactName, email: r.contactEmail?.trim() || null, phone: r.contactPhone?.trim() || null } : undefined,
    });
  });

  if (errors.length) return { errors: errors.slice(0, 50), error: `Nothing was imported: ${errors.length} row(s) need fixing first.` };
  if (!rows.length) return { error: "The file has no supplier rows." };

  const numbers = await nextSupplierNumbers(user.tenantId, rows.length);
  await db.$transaction(
    rows.map((r, i) =>
      db.supplier.create({
        data: {
          ...r.data,
          tenantId: user.tenantId,
          number: numbers[i],
          contacts: r.contact ? { create: { ...r.contact, isPrimary: true } } : undefined,
        },
      }),
    ),
  );
  await audit({ tenantId: user.tenantId, userId: user.id, action: "supplier.imported", entityType: "Supplier", details: { count: rows.length, file: file.name } });
  revalidatePath("/suppliers");
  return { created: rows.length };
}

// Quick status changes from the supplier page: deactivate (archive), block, reactivate, or delete.
// Delete is only allowed while no purchase order uses the supplier; otherwise archive keeps the history.
export async function changeSupplierStatus(formData: FormData) {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.manage")) redirect("/suppliers");
  const id = String(formData.get("id") ?? "");
  const op = String(formData.get("op") ?? "");
  const s = await db.supplier.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!s) redirect("/suppliers");
  const back = (q: string) => redirect(`/suppliers/${id}?${q}`);
  if (op === "delete") {
    const pos = await db.purchaseOrder.count({ where: { supplierId: id } });
    if (pos) return back(`error=${encodeURIComponent(`${s.name} has ${pos} purchase order(s), so it cannot be deleted. Deactivate it instead: it stays in the history but cannot be chosen on new POs.`)}`);
    const evaluations = (await db.supplierEvaluation.count({ where: { supplierId: id } })) + (await db.questionnaireRequest.count({ where: { supplierId: id } })) + (await db.improvementAction.count({ where: { supplierId: id } }));
    if (evaluations) return back(`error=${encodeURIComponent(`${s.name} has evaluations, questionnaires or improvement actions, so it cannot be deleted. Deactivate it instead: it stays in the history but cannot be chosen on new POs.`)}`);
    const uploaded = await db.spendRow.count({ where: { supplierId: id } });
    if (uploaded) return back(`error=${encodeURIComponent(`${s.name} has ${uploaded} uploaded purchase(s) in Spend analysis, so it cannot be deleted. Deactivate it instead: it stays in the history but cannot be chosen on new POs.`)}`);
    const invoices = await db.invoice.count({ where: { supplierId: id } });
    if (invoices) return back(`error=${encodeURIComponent(`${s.name} has ${invoices} invoice(s), so it cannot be deleted. Deactivate it instead: the history stays.`)}`);
    const inCatalog = await db.catalogItem.count({ where: { supplierId: id } });
    if (inCatalog) return back(`error=${encodeURIComponent(`${s.name} has ${inCatalog} item(s) in the Catalog, so it cannot be deleted. Deactivate it instead: its items are then hidden, and the price history stays.`)}`);
    await db.spendRule.deleteMany({ where: { tenantId: user.tenantId, field: "SUPPLIER", value: id } });
    await db.supplier.delete({ where: { id } });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "supplier.deleted", entityType: "Supplier", entityId: id, details: { name: s.name, number: s.number } });
    revalidatePath("/suppliers");
    redirect(`/suppliers?deleted=${encodeURIComponent(s.name)}`);
  }
  if (op === "prefer" || op === "unprefer") {
    await db.supplier.update({ where: { id }, data: { isPreferred: op === "prefer" } });
    await audit({ tenantId: user.tenantId, userId: user.id, action: op === "prefer" ? "supplier.marked as preferred" : "supplier.no longer preferred", entityType: "Supplier", entityId: id, details: { name: s.name } });
    revalidatePath("/suppliers"); revalidatePath("/catalog", "layout");
    return back(`msg=${encodeURIComponent(op === "prefer" ? "Marked as preferred. In the catalog, employees see the products of this supplier first." : "The supplier is no longer marked as preferred.")}`);
  }
  const status = ({ archive: "ARCHIVED", block: "BLOCKED", activate: "ACTIVE" } as const)[op as "archive" | "block" | "activate"];
  if (!status) return back("");
  await db.supplier.update({ where: { id }, data: { status } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: `supplier.${op === "activate" ? "reactivated" : op === "block" ? "blocked" : "deactivated"}`, entityType: "Supplier", entityId: id, details: { name: s.name } });
  revalidatePath("/suppliers");
  back(`msg=${encodeURIComponent(status === "ACTIVE" ? "Supplier is active again." : status === "BLOCKED" ? "Supplier blocked: it cannot be chosen on new POs." : "Supplier deactivated: it cannot be chosen on new POs, and its history is kept.")}`);
}
