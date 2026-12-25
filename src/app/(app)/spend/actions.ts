"use server";

import { createHash, randomUUID } from "node:crypto";
import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { openSheets } from "@/lib/sheet-import";
import { nextSupplierNumbers } from "@/lib/suppliers";
import { canManageSpend, spendCompanyIds } from "@/lib/spend";
import { FIELDS, aliasKey, findColumns, headKey, type Columns } from "@/lib/spend-parse";
import { MAX_FILE_MB, MAX_ROWS, checkImport, guessOptions, packRows, sameCompany, type ImportOptions } from "@/lib/spend-import";
import type { Prisma, SpendRuleField } from "@/generated/prisma/client";
import { formatDate } from "@/lib/dates";

async function requireManager() {
  const user = await requireUser();
  if (!canManageSpend(user)) redirect("/spend");
  return user;
}
const go = (path: string, msg: Record<string, string> = {}) => redirect(`${path}${Object.keys(msg).length ? `?${new URLSearchParams(msg)}` : ""}`);

// ---- Uploads ----

const noData = { data: true, file: true } as const;
const sha = (x: string | Uint8Array) => createHash("sha256").update(x).digest("hex");
const TOO_MANY = `The sheet has more than ${MAX_ROWS.toLocaleString("en-GB")} rows. Please split it, for example one file per year.`;

// Reads one sheet and prepares the choices: those of the last file with the same headings, or the app's own proposal.
async function readInto(tenantId: string, book: Awaited<ReturnType<typeof openSheets>>, index: number) {
  const part = await book.read(index, MAX_ROWS + 16);
  if (part.rows.length > MAX_ROWS + 15) return null;
  const { headerRow, columns } = findColumns(part.rows), head = part.rows[headerRow] ?? [], key = sha(headKey(head));
  const [layout, currencies] = await Promise.all([db.spendLayout.findUnique({ where: { tenantId_headKey: { tenantId, headKey: key } } }), db.currency.findMany({ select: { code: true } })]);
  const guess = guessOptions(head, columns, new Set(currencies.map((c) => c.code)), part.rows.slice(headerRow + 1));
  const old = layout?.options as ImportOptions | undefined;
  // Choices from before the app knew payment terms and buyers are completed with them.
  const added = old && !old.fields ? Object.fromEntries((["paymentTerm", "buyer"] as const).filter((k) => guess.columns[k] !== undefined && !Object.values(old.columns).includes(guess.columns[k]!)).map((k) => [k, guess.columns[k]])) : {};
  const options: ImportOptions = old ? { ...old, columns: { ...old.columns, ...added }, remembered: true } : guess;
  return { sheetName: book.sheets[index].name, headerRow, headKey: key, data: await packRows(part), options: options as Prisma.InputJsonValue };
}

export async function uploadPurchases(formData: FormData) {
  const user = await requireManager();
  const path = "/spend/upload", fail = (error: string) => go(path, { error });
  const companyId = String(formData.get("companyId") ?? "");
  if (!spendCompanyIds(user).includes(companyId)) return fail("Choose a company.");
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return fail("Choose an Excel or CSV file.");
  if (file.size > MAX_FILE_MB * 1024 * 1024) return fail(`The file is larger than ${MAX_FILE_MB} MB. Please split it, for example one file per year.`);
  if (!/\.(xlsx|csv|txt)$/i.test(file.name)) return fail("Please use an .xlsx or .csv file. In Excel choose File → Save as → Excel Workbook.");
  const bytes = new Uint8Array(await file.arrayBuffer()), fileHash = sha(bytes);
  const same = await db.spendImport.findMany({ where: { tenantId: user.tenantId, companyId, fileHash }, omit: noData });
  const open = same.find((x) => x.status === "CHECKING"), done = new Set(same.map((x) => x.sheetName));
  if (open) return go(`${path}/${open.id}`);
  let part: Awaited<ReturnType<typeof readInto>>, sheets: { name: string; rows: number | null }[];
  try {
    const book = await openSheets(file.name, bytes);
    sheets = book.sheets.map((x) => ({ name: x.name, rows: x.size }));
    // The sheet with the most headings we know, and the most rows when several look the same.
    const best = book.sheets.map((x, i) => ({ i, name: x.name, known: x.first.length > 1 ? Object.keys(findColumns(x.first).columns).length : -1, size: x.size ?? 0 }))
      .filter((x) => !done.has(x.name)).sort((x, y) => y.known - x.known || y.size - x.size)[0];
    if (!best) return fail(`This file was already uploaded on ${formatDate(same[0].savedAt)} (${same[0].fileName}). Remove it below first if you want to upload it again.`);
    if (best.known < 0) return fail("The file has no rows. The first row of the sheet must have the headings.");
    part = await readInto(user.tenantId, book, best.i);
  } catch (e) {
    unstable_rethrow(e);
    console.error("Purchase file could not be read:", e instanceof Error ? e.message : e);
    return fail("The file could not be read. Open it in Excel, save it as an Excel Workbook (.xlsx) and try again.");
  }
  if (!part) return fail(TOO_MANY);
  const created = await db.spendImport.create({
    data: { tenantId: user.tenantId, companyId, fileName: file.name.slice(0, 200), fileHash, sheets, ...(sheets.length > 1 ? { file: bytes } : {}), ...part, createdById: user.id }, select: { id: true },
  });
  go(`${path}/${created.id}`);
}

const openImport = (tenantId: string, companyIds: string[], id: string) => db.spendImport.findFirst({ where: { id, tenantId, companyId: { in: companyIds }, status: "CHECKING" }, omit: { file: true } });

export async function chooseSheet(formData: FormData) {
  const user = await requireManager();
  const imp = await db.spendImport.findFirst({ where: { id: String(formData.get("id") ?? ""), tenantId: user.tenantId, companyId: { in: spendCompanyIds(user) }, status: "CHECKING" }, omit: { data: true } });
  if (!imp?.file) return go("/spend/upload", { error: "This upload is no longer open." });
  const book = await openSheets(imp.fileName, imp.file), index = Number(formData.get("sheet"));
  if (!book.sheets[index]) return go(`/spend/upload/${imp.id}`, { error: "Choose a sheet." });
  const part = await readInto(user.tenantId, book, index);
  if (!part) return go(`/spend/upload/${imp.id}`, { error: TOO_MANY });
  await db.spendImport.update({ where: { id: imp.id }, data: part, select: { id: true } });
  go(`/spend/upload/${imp.id}`);
}

// Rows the user does not want, such as orders to companies of the same group.
export async function leaveOutRows(formData: FormData) {
  const user = await requireManager();
  const imp = await db.spendImport.findFirst({ where: { id: String(formData.get("id") ?? ""), tenantId: user.tenantId, companyId: { in: spendCompanyIds(user) }, status: "CHECKING" }, omit: noData });
  if (!imp) return go("/spend/upload", { error: "This upload is no longer open." });
  const options = imp.options as ImportOptions, column = Number(formData.get("column"));
  const values = formData.getAll("value").map((v) => String(v).slice(0, 1000));
  if (!Number.isInteger(column) || column < 0) return go(`/spend/upload/${imp.id}`);
  const others = (options.leaveOut ?? []).filter((x) => x.column !== column);
  const mine = formData.get("mode") === "add" ? [...(options.leaveOut ?? []).filter((x) => x.column === column).map((x) => x.value), ...values] : values;
  const leaveOut = [...others, ...[...new Set(mine)].map((value) => ({ column, value }))].slice(0, 200);
  await db.spendImport.update({ where: { id: imp.id }, data: { options: { ...options, leaveOut } as Prisma.InputJsonValue }, select: { id: true } });
  go(`/spend/upload/${imp.id}`);
}

export async function chooseColumns(formData: FormData) {
  const user = await requireManager();
  const imp = await openImport(user.tenantId, spendCompanyIds(user), String(formData.get("id") ?? ""));
  if (!imp) return go("/spend/upload", { error: "This upload is no longer open." });
  const columns: Columns = {};
  for (const f of FIELDS) {
    const v = String(formData.get(`col_${f.key}`) ?? ""), n = Number(v);
    if (v !== "" && Number.isInteger(n) && n >= 0 && n < 16_384) columns[f.key] = n;
  }
  const currency = String(formData.get("currency") ?? "");
  const { leaveOut } = imp.options as ImportOptions;
  const options: ImportOptions = { columns, ...(leaveOut ? { leaveOut } : {}), ...(currency && (await db.currency.count({ where: { code: currency } })) ? { currency } : {}) };
  await db.spendImport.update({ where: { id: imp.id }, data: { options: options as Prisma.InputJsonValue }, select: { id: true } });
  go(`/spend/upload/${imp.id}`);
}

export async function savePurchases(formData: FormData) {
  const user = await requireManager();
  const t = user.tenantId, id = String(formData.get("id") ?? "");
  const imp = await openImport(t, spendCompanyIds(user), id);
  if (!imp) return go("/spend/upload", { error: "This upload was already saved or cancelled." });
  const fail = (error: string) => go(`/spend/upload/${id}`, { error });
  if (await db.spendImport.count({ where: { tenantId: t, companyId: imp.companyId, fileHash: imp.fileHash, sheetName: imp.sheetName, status: "SAVED" } })) return fail("This sheet was already uploaded.");
  const check = await checkImport(imp);
  if (!check.ready.length) return fail("There are no good rows to save.");

  // Decide for every unknown name: the same as an existing supplier, a new supplier, or leave its rows out.
  const suppliers = await db.supplier.findMany({ where: { tenantId: t }, select: { id: true, name: true, number: true } });
  const ids = new Set(suppliers.map((s) => s.id)), byLabel = new Map(suppliers.flatMap((s) => [[aliasKey(`${s.name} (${s.number})`), s.id], [aliasKey(s.name), s.id]] as [string, string][]));
  const chosen = new Map<string, string | null>(); // name key → supplier id, null = leave out
  const create = new Map<string, { name: string; countryCode: string | null; erpNumber: string | null; keys: string[] }>();
  for (const [i, n] of check.names.entries()) {
    const other = String(formData.get(`other_${i}`) ?? "").trim();
    // The screen sends the name along, so a changed list can never mix up two suppliers.
    const choice = formData.get(`name_${i}`) === n.key ? String(formData.get(`choice_${i}`) ?? "") : "";
    if (other) {
      const found = byLabel.get(aliasKey(other));
      if (!found) return fail(`“${other}” is not in your Supplier Master. Choose a name from the list, or choose New supplier for “${n.name}”.`);
      chosen.set(n.key, found);
    } else if (choice === "skip") chosen.set(n.key, null);
    else if (choice.startsWith("s:") && ids.has(choice.slice(2))) chosen.set(n.key, choice.slice(2));
    else if (choice === "new" || (!n.suggestion && !choice)) {
      const k = sameCompany(n.name), c = create.get(k);
      if (c) c.keys.push(n.key);
      else create.set(k, { name: n.name, countryCode: n.country, erpNumber: n.number, keys: [n.key] });
    } else return fail(`Please decide what to do with “${n.name}”.`);
  }
  const used = new Set(check.ready.map((r) => r.supplierKey));
  const numbers = create.size ? await nextSupplierNumbers(t, create.size) : [];
  let rowCount = 0, lastYear = 0;
  const saved = await db.$transaction(async (tx) => {
    // Only one of two simultaneous clicks gets past this line.
    const { count } = await tx.spendImport.updateMany({ where: { id, status: "CHECKING" }, data: { status: "SAVED", savedAt: new Date(), data: null, file: null } });
    if (!count) return false;
    const added = [...create.values()].map((c, i) => ({ ...c, id: randomUUID(), number: numbers[i] }));
    for (let i = 0; i < added.length; i += 1000) await tx.supplier.createMany({
      data: added.slice(i, i + 1000).map((c) => ({ id: c.id, tenantId: t, number: c.number, name: c.name, status: "DRAFT" as const, countryCode: c.countryCode, erpNumber: c.erpNumber?.slice(0, 50), notes: `Added from the uploaded file ${imp.fileName}` })),
    });
    for (const c of added) for (const k of c.keys) chosen.set(k, c.id);
    const aliases = [...chosen].filter(([k, v]) => v && used.has(k)).map(([name, supplierId]) => ({ tenantId: t, name, supplierId: supplierId! }));
    if (aliases.length) await tx.supplierAlias.createMany({ data: aliases, skipDuplicates: true });
    const rows = check.ready.flatMap((r) => { const supplierId = r.supplierId ?? chosen.get(r.supplierKey); return supplierId ? [{ r, supplierId }] : []; });
    rowCount = rows.length;
    lastYear = rows.reduce((y, { r }) => Math.max(y, r.date.getUTCFullYear()), 0);
    // Written as JSON in large steps, because row by row takes minutes for a large file.
    for (let j = 0; j < rows.length; j += 1000) {
      const part = JSON.stringify(rows.slice(j, j + 1000).map(({ r, supplierId }) => ({
        id: randomUUID(), supplierId, date: r.date.toISOString().slice(0, 10), amount: r.amount, currencyCode: r.currencyCode, quantity: r.quantity, description: r.description, categoryId: r.categoryId, categoryText: r.categoryText,
        itemNo: r.itemNo, materialGroup: r.materialGroup, glCode: r.glCode, costCentre: r.costCentre, department: r.department, invoiceNo: r.invoiceNo, poNo: r.poNo, paymentTerm: r.paymentTerm, buyer: r.buyer, extra: check.extraOf(r.row),
      })));
      await tx.$executeRaw`
        INSERT INTO "SpendRow" ("id", "tenantId", "companyId", "importId", "supplierId", "date", "amount", "currencyCode", "quantity", "description", "categoryId", "categoryText", "itemNo", "materialGroup", "glCode", "costCentre", "department", "invoiceNo", "poNo", "paymentTerm", "buyer", "extra")
        SELECT x."id", ${t}, ${imp.companyId}, ${id}, x."supplierId", x."date", x."amount", x."currencyCode", x."quantity", x."description", x."categoryId", x."categoryText", x."itemNo", x."materialGroup", x."glCode", x."costCentre", x."department", x."invoiceNo", x."poNo", x."paymentTerm", x."buyer", x."extra"
        FROM jsonb_to_recordset(${part}::jsonb) AS x("id" text, "supplierId" text, "date" date, "amount" numeric, "currencyCode" text, "quantity" numeric, "description" text, "categoryId" text, "categoryText" text, "itemNo" text, "materialGroup" text, "glCode" text, "costCentre" text, "department" text, "invoiceNo" text, "poNo" text, "paymentTerm" text, "buyer" text, "extra" jsonb)`;
    }
    const options = { ...(imp.options as ImportOptions), remembered: undefined, fields: FIELDS.length };
    await tx.spendLayout.upsert({ where: { tenantId_headKey: { tenantId: t, headKey: imp.headKey } }, create: { tenantId: t, headKey: imp.headKey, options: options as Prisma.InputJsonValue }, update: { options: options as Prisma.InputJsonValue } });
    await tx.spendImport.update({ where: { id }, data: { rowCount, skipped: check.skipped.length + check.ready.length - rowCount, problems: check.problems.length }, select: { id: true } });
    return true;
  }, { timeout: 120_000 });
  if (!saved) return go("/spend/upload", { error: "This upload was already saved." });
  await audit({ tenantId: t, userId: user.id, action: "spend.uploaded", entityType: "SpendImport", entityId: id, details: { file: imp.fileName, rows: rowCount, newSuppliers: create.size } });
  revalidatePath("/spend", "layout");
  go("/spend/upload", { msg: `${rowCount.toLocaleString("en-GB")} purchases saved from ${imp.fileName}${create.size ? `, and ${create.size} new supplier${create.size === 1 ? "" : "s"} added to the Supplier Master as drafts` : ""}.`, ...(lastYear ? { year: String(lastYear) } : {}) });
}

export async function removeImport(formData: FormData) {
  const user = await requireManager();
  const where = { id: String(formData.get("id") ?? ""), tenantId: user.tenantId, companyId: { in: spendCompanyIds(user) } };
  const imp = await db.spendImport.findFirst({ where, omit: noData });
  if (!imp) return go("/spend/upload");
  await db.spendImport.deleteMany({ where });
  if (imp.status === "SAVED") await audit({ tenantId: user.tenantId, userId: user.id, action: "spend.upload_removed", entityType: "SpendImport", entityId: imp.id, details: { file: imp.fileName, rows: imp.rowCount } });
  revalidatePath("/spend", "layout");
  go("/spend/upload", { msg: imp.status === "SAVED" ? `${imp.fileName} and its ${imp.rowCount.toLocaleString("en-GB")} purchases were removed. Suppliers that were added stay in the Supplier Master.` : "Upload cancelled. Nothing was saved." });
}

// ---- Sorting ----

const RULE_FIELDS: SpendRuleField[] = ["CATEGORY_TEXT", "ITEM", "MATERIAL_GROUP", "SUPPLIER", "GL", "COST_CENTRE"];

export async function saveRule(formData: FormData) {
  const user = await requireManager();
  const fail = (error: string) => go("/spend/sort", { error });
  const categoryId = String(formData.get("categoryId") ?? "");
  const [field, ...rest] = String(formData.get("target") ?? "").split("|");
  const value = rest.join("|").trim().slice(0, 200);
  const category = await db.category.findFirst({ where: { id: categoryId, tenantId: user.tenantId } });
  if (!category) return fail("Choose a category first.");
  if (!RULE_FIELDS.includes(field as SpendRuleField) || !value) return fail("Choose what to remember.");
  const key = field === "SUPPLIER" ? value : value.toLowerCase();
  if (field === "SUPPLIER" && !(await db.supplier.count({ where: { id: value, tenantId: user.tenantId } }))) return fail("Supplier not found.");
  await db.spendRule.upsert({
    where: { tenantId_field_value: { tenantId: user.tenantId, field: field as SpendRuleField, value: key } },
    create: { tenantId: user.tenantId, field: field as SpendRuleField, value: key, categoryId, createdById: user.id }, update: { categoryId },
  });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "spend.rule_saved", entityType: "SpendRule", details: { field, value: key, category: category.name } });
  revalidatePath("/spend", "layout");
  go("/spend/sort", { msg: `Saved. These purchases are now in ${category.name}, and new ones will be too.` });
}

export async function deleteRule(formData: FormData) {
  const user = await requireManager();
  const { count } = await db.spendRule.deleteMany({ where: { id: String(formData.get("id") ?? ""), tenantId: user.tenantId } });
  if (count) await audit({ tenantId: user.tenantId, userId: user.id, action: "spend.rule_deleted", entityType: "SpendRule" });
  revalidatePath("/spend", "layout");
  go("/spend/sort", { msg: "Rule removed. Its purchases are sorted again without it." });
}
