"use server";

import { createHash } from "node:crypto";
import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { isoDate, readTyped, today } from "@/lib/dates";
import { openSheets } from "@/lib/sheet-import";
import { packRows } from "@/lib/spend-import";
import { headKey } from "@/lib/spend-parse";
import { BUYABLE, canShop, canUseCatalog, catalogCompanies, catalogWhere, createDraftPos, loadOffers, shopMembership } from "@/lib/catalog";
import { shopOffers } from "@/lib/shop";
import { offerWarnings, partKey, readUnit, type Offer, type Tier } from "@/lib/catalog-shared";
import { CATALOG_FIELDS, findCatalogColumns, readLink, round6, tierQty, type CatalogColumns, type CatalogOptions } from "@/lib/catalog-parse";
import { MAX_ITEMS, MAX_LIST_MB, checkPriceList, keys, writePriceList } from "@/lib/catalog-import";
import type { Prisma } from "@/generated/prisma/client";

async function requireBuyer() {
  const user = await requireUser();
  if (!canUseCatalog(user)) redirect("/dashboard");
  return user;
}
const go = (path: string, msg: Record<string, string> = {}) => redirect(`${path}${Object.keys(msg).length ? `?${new URLSearchParams(msg)}` : ""}`);
const str = (f: FormData, k: string, max = 500) => String(f.get(k) ?? "").trim().slice(0, max);
const sha = (x: string) => createHash("sha256").update(x).digest("hex");
const n = (v: number) => v.toLocaleString("en-GB");

// ---- Price lists ----

type Book = Awaited<ReturnType<typeof openSheets>>;
const TOO_MANY = `The sheet has more than ${n(MAX_ITEMS)} rows. Please split it into several files.`;
const known = (first: string[][]) => { const f = findCatalogColumns(first); return Object.keys(f.columns).length + ((first[f.headerRow] ?? []).some((h) => tierQty(h)) ? 1 : 0); };

// Reads one sheet with the choices of the supplier's last file with the same headings, or the app's own proposal.
async function readInto(supplierId: string, book: Book, index: number) {
  const part = await book.read(index, MAX_ITEMS + 16);
  if (part.rows.length > MAX_ITEMS + 15) return null;
  const { headerRow, columns } = findCatalogColumns(part.rows), key = sha(headKey(part.rows[headerRow] ?? []));
  const last = await db.catalogImport.findFirst({ where: { supplierId, headKey: key, status: "SAVED" }, orderBy: { savedAt: "desc" }, select: { options: true } });
  const options: CatalogOptions = last ? { ...(last.options as CatalogOptions), remembered: true } : { columns };
  return { sheetName: book.sheets[index].name, headerRow, headKey: key, data: await packRows(part), options: options as Prisma.InputJsonValue };
}

export async function uploadPriceList(formData: FormData) {
  const user = await requireBuyer(), t = user.tenantId, path = "/catalog/upload";
  const supplierId = str(formData, "supplierId"), fail = (error: string) => go(path, { error, ...(supplierId ? { supplier: supplierId } : {}) });
  if (!(await db.supplier.count({ where: { id: supplierId, tenantId: t, status: { in: [...BUYABLE] } } }))) return fail("Choose a supplier.");
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return fail("Choose an Excel or CSV file.");
  if (file.size > MAX_LIST_MB * 1024 * 1024) return fail(`The file is larger than ${MAX_LIST_MB} MB. Please split it into several files.`);
  if (!/\.(xlsx|csv|txt)$/i.test(file.name)) return fail("Please use an .xlsx or .csv file. In Excel choose File → Save as → Excel Workbook.");
  let part: Awaited<ReturnType<typeof readInto>>, sheets: { name: string; rows: number | null }[];
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const book = await openSheets(file.name, bytes);
    sheets = book.sheets.map((x) => ({ name: x.name, rows: x.size }));
    const best = book.sheets.map((x, i) => ({ i, known: x.first.length > 1 ? known(x.first) : -1, size: x.size ?? 0 })).sort((x, y) => y.known - x.known || y.size - x.size)[0];
    if (!best || best.known < 0) return fail("The file has no rows. The first row of the sheet must have the headings.");
    part = await readInto(supplierId, book, best.i);
  } catch (e) {
    unstable_rethrow(e);
    console.error("Price list could not be read:", e instanceof Error ? e.message : e);
    return fail("The file could not be read. Open it in Excel, save it as an Excel Workbook (.xlsx) and try again.");
  }
  if (!part) return fail(TOO_MANY);
  const created = await db.catalogImport.create({ data: { tenantId: t, supplierId, fileName: file.name.slice(0, 200), sheets, ...(sheets.length > 1 ? { file: bytes } : {}), ...part, createdById: user.id }, select: { id: true } });
  go(`${path}/${created.id}`);
}

const openImport = (tenantId: string, id: string) => db.catalogImport.findFirst({ where: { id, tenantId, status: "CHECKING" }, omit: { file: true } });
const CLOSED = { error: "This upload was already saved or cancelled." };

export async function chooseListSheet(formData: FormData) {
  const user = await requireBuyer();
  const imp = await db.catalogImport.findFirst({ where: { id: str(formData, "id"), tenantId: user.tenantId, status: "CHECKING" }, omit: { data: true } });
  if (!imp?.file) return go("/catalog/upload", CLOSED);
  const book = await openSheets(imp.fileName, imp.file), index = Number(formData.get("sheet")), path = `/catalog/upload/${imp.id}`;
  if (!book.sheets[index]) return go(path, { error: "Choose a sheet." });
  const part = await readInto(imp.supplierId, book, index);
  if (!part) return go(path, { error: TOO_MANY });
  await db.catalogImport.update({ where: { id: imp.id }, data: part, select: { id: true } });
  go(path);
}

export async function chooseListColumns(formData: FormData) {
  const user = await requireBuyer();
  const imp = await openImport(user.tenantId, str(formData, "id"));
  if (!imp) return go("/catalog/upload", CLOSED);
  const columns: CatalogColumns = {};
  for (const f of CATALOG_FIELDS) {
    const v = str(formData, `col_${f.key}`), i = Number(v);
    if (v !== "" && Number.isInteger(i) && i >= 0 && i < 16_384) columns[f.key] = i;
  }
  const currency = str(formData, "currency", 3), unit = readUnit(str(formData, "unit", 30));
  const options: CatalogOptions = { columns, ...(currency && (await db.currency.count({ where: { code: currency } })) ? { currency } : {}), ...(unit ? { unit } : {}), ...(formData.get("tiersShown") && !formData.get("tiers") ? { noTiers: true } : {}) };
  await db.catalogImport.update({ where: { id: imp.id }, data: { options: options as Prisma.InputJsonValue }, select: { id: true } });
  go(`/catalog/upload/${imp.id}`);
}

const dateOf = (v: string) => { const iso = readTyped(v, true); return iso ? new Date(iso) : null; };

export async function savePriceList(formData: FormData) {
  const user = await requireBuyer(), t = user.tenantId, id = str(formData, "id"), path = `/catalog/upload/${id}`;
  const imp = await openImport(t, id);
  if (!imp) return go("/catalog/upload", CLOSED);
  const from = dateOf(str(formData, "from")) ?? today(), toText = str(formData, "to"), to = toText ? dateOf(toText) : null;
  if (toText && !to) return go(path, { error: "The last day of the prices is not a date." });
  if (to && (to < from || to < today())) return go(path, { error: "The prices would end before they start." });
  const c = await checkPriceList(imp, { from, to });
  if (c.missing.length) return go(path, { error: `Please show the app where to find: ${c.missing.join(", ")}.` });
  if (!c.fresh.length && !c.updates.length && !(formData.get("absent") === "off" && c.absent.length)) return go(path, { error: "There is nothing to save in this file." });
  const off = formData.get("absent") === "off";
  let saved: boolean;
  try { saved = await writePriceList(imp, c, user.id, off); } catch (e) {
    if ((e as { code?: string }).code === "P2002") return go(path, { error: "Someone else has just saved a list for this supplier. Please check the numbers again." });
    throw e;
  }
  if (!saved) return go("/catalog/upload", CLOSED);
  await audit({ tenantId: t, userId: user.id, action: "catalog.list_saved", entityType: "Supplier", entityId: imp.supplierId, details: { file: imp.fileName, added: c.fresh.length, prices: c.changes.length, switchedOff: off ? c.absent.length : 0, leftOut: c.problems.length } });
  revalidatePath("/catalog", "layout");
  const parts = [c.fresh.length && `${n(c.fresh.length)} new item${c.fresh.length === 1 ? "" : "s"}`, c.changes.length && `${n(c.changes.length)} with a new price`, c.updates.length > c.changes.length && `${n(c.updates.length - c.changes.length)} updated`, off && c.absent.length && `${n(c.absent.length)} no longer available`].filter(Boolean);
  go("/catalog", { supplier: imp.supplierId, msg: `${c.supplier.name}: ${parts.join(", ")}.${from > today() && c.hasPrices ? ` The new prices start on ${isoDate(from).split("-").reverse().join("/")}.` : ""}` });
}

export async function cancelPriceList(formData: FormData) {
  const user = await requireBuyer();
  await db.catalogImport.deleteMany({ where: { id: str(formData, "id"), tenantId: user.tenantId, status: "CHECKING" } });
  go("/catalog/upload", { msg: "The upload was cancelled. Nothing was saved." });
}

// Takes back the last list of a supplier: its prices, and the items it added.
export async function undoPriceList(formData: FormData) {
  const user = await requireBuyer(), t = user.tenantId;
  const imp = await db.catalogImport.findFirst({ where: { id: str(formData, "id"), tenantId: t, status: "SAVED" }, select: { id: true, supplierId: true, fileName: true, savedAt: true } });
  if (!imp) return go("/catalog/upload", { error: "This upload was already removed." });
  if (await db.catalogImport.count({ where: { supplierId: imp.supplierId, status: "SAVED", savedAt: { gt: imp.savedAt! } } })) return go("/catalog/upload", { error: "Only the last list of a supplier can be undone. Undo the newer one first." });
  const kept = await db.$transaction(async (tx) => {
    const gone = await tx.catalogImport.deleteMany({ where: { id: imp.id } });
    if (!gone.count) return 0;
    await tx.catalogPrice.deleteMany({ where: { importId: imp.id } });
    await tx.catalogItem.updateMany({ where: { offByImportId: imp.id }, data: { isAvailable: true, offByImportId: null } });
    // Items already on a PO, or with a price added later by hand, stay.
    await tx.catalogItem.deleteMany({ where: { importId: imp.id, poLines: { none: {} }, prices: { none: {} } } });
    return (await tx.catalogItem.updateMany({ where: { importId: imp.id, prices: { none: {} } }, data: { isAvailable: false } })).count;
  }, { timeout: 60_000 });
  await audit({ tenantId: t, userId: user.id, action: "catalog.list_undone", entityType: "Supplier", entityId: imp.supplierId, details: { file: imp.fileName } });
  revalidatePath("/catalog", "layout");
  go("/catalog/upload", { msg: `${imp.fileName} was undone.${kept ? ` ${kept} item${kept === 1 ? " is" : "s are"} already on a PO and ${kept === 1 ? "was" : "were"} marked as not available.` : ""}` });
}

// ---- Items ----

export type ItemState = { error?: string };
const positive = (v: string) => { const x = Number(v.replace(",", ".")); return v && Number.isFinite(x) && x > 0 && x < 1e12 ? Math.round(x * 1e4) / 1e4 : null; };

// The price fields of a form. Quantity prices are typed in pairs.
async function readPrice(f: FormData): Promise<{ error: string } | { price: number; currencyCode: string; validFrom: Date; validTo: Date | null; breaks: Tier[] }> {
  const price = Number(str(f, "price").replace(",", ".")), currencyCode = str(f, "currencyCode", 3);
  if (!str(f, "price") || !(price > 0) || price > 1e9 || !round6(price)) return { error: "Enter a price above 0." };
  if (!(await db.currency.count({ where: { code: currencyCode } }))) return { error: "Choose a currency." };
  const fromText = str(f, "validFrom"), toText = str(f, "validTo"), validFrom = fromText ? dateOf(fromText) : today(), validTo = toText ? dateOf(toText) : null;
  if (!validFrom || (toText && !validTo)) return { error: "Please check the dates of the price." };
  if (validTo && validTo < validFrom) return { error: "The price would end before it starts." };
  const qtys = f.getAll("breakQty").map(String), prices = f.getAll("breakPrice").map(String), breaks: Tier[] = [];
  for (const [i, q] of qtys.entries()) {
    if (!q.trim() && !prices[i]?.trim()) continue;
    const qty = positive(q.trim()), p = Number((prices[i] ?? "").replace(",", "."));
    if (!qty || !(p > 0) || p > 1e9) return { error: "Each quantity price needs a quantity and a price above 0." };
    if (breaks.some((b) => b.qty === qty)) return { error: `There are two prices for the quantity ${n(qty)}.` };
    breaks.push({ qty, price: round6(p) });
  }
  return { price: round6(price), currencyCode, validFrom, validTo, breaks: breaks.sort((a, b) => a.qty - b.qty) };
}

export async function saveItem(_prev: ItemState, formData: FormData): Promise<ItemState> {
  const user = await requireBuyer(), t = user.tenantId, id = str(formData, "id");
  const supplierPartNo = str(formData, "supplierPartNo", 60).replace(/\s+/g, " "), description = str(formData, "description"), unit = readUnit(str(formData, "unit", 30));
  if (!supplierPartNo) return { error: "Enter the supplier part number." };
  if (!description) return { error: "Enter a description." };
  if (!unit) return { error: "Enter a unit, for example pcs." };
  const linkText = str(formData, "link", 1000), link = linkText ? readLink(linkText) : null;
  if (linkText && !link) return { error: "The link must start with https:// or www." };
  const pictureText = str(formData, "imageUrl", 1000), imageUrl = pictureText ? readLink(pictureText) : null;
  if (pictureText && !imageUrl) return { error: "The web address of the picture must start with https:// or www." };
  const categoryId = str(formData, "categoryId") || null;
  if (categoryId && !(await db.category.count({ where: { id: categoryId, tenantId: t } }))) return { error: "Choose a category from the list." };
  for (const [k, label] of [["minQty", "minimum order quantity"], ["packSize", "pack size"], ["leadTimeDays", "delivery time"]] as const) if (str(formData, k) && positive(str(formData, k)) === null) return { error: `The ${label} must be a number above 0.` };
  const lead = positive(str(formData, "leadTimeDays"));
  if (lead && lead > 1000) return { error: "The delivery time is longer than 1,000 days." };
  const main = { supplierPartNo, erpPartNo: str(formData, "erpPartNo", 60) || null, description, manufacturer: str(formData, "manufacturer", 100) || null, manufacturerPartNo: str(formData, "manufacturerPartNo", 60) || null };
  const data = { ...main, partKey: partKey(supplierPartNo), ...keys(main), unit, categoryId, link, imageUrl, isPreferred: formData.get("isPreferred") === "on", minQty: positive(str(formData, "minQty")), packSize: positive(str(formData, "packSize")), leadTimeDays: lead === null ? null : Math.max(1, Math.round(lead)) };
  let itemId = id;
  try {
    if (id) {
      if (!(await db.catalogItem.updateMany({ where: { id, tenantId: t }, data })).count) return { error: "This item no longer exists." };
    } else {
      const supplierId = str(formData, "supplierId");
      if (!(await db.supplier.count({ where: { id: supplierId, tenantId: t, status: { in: [...BUYABLE] } } }))) return { error: "Choose a supplier." };
      const p = await readPrice(formData);
      if ("error" in p) return p;
      itemId = (await db.catalogItem.create({ data: { ...data, tenantId: t, supplierId, prices: { create: { ...p, createdById: user.id } } } })).id;
    }
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { error: `This supplier already has an item with the number ${supplierPartNo}.` };
    throw e;
  }
  await audit({ tenantId: t, userId: user.id, action: id ? "catalog.item_changed" : "catalog.item_added", entityType: "CatalogItem", entityId: itemId, details: { partNo: supplierPartNo } });
  revalidatePath("/catalog", "layout");
  go(`/catalog/${itemId}`, { msg: id ? "Saved." : "The item is in the catalog." });
  return {};
}

export async function addPrice(_prev: ItemState, formData: FormData): Promise<ItemState> {
  const user = await requireBuyer(), item = await db.catalogItem.findFirst({ where: { id: str(formData, "id"), tenantId: user.tenantId } });
  if (!item) return { error: "This item no longer exists." };
  const p = await readPrice(formData);
  if ("error" in p) return p;
  if (p.validFrom < today()) return { error: "A new price can start today or later. Prices of the past stay as they were." };
  await db.catalogPrice.create({ data: { ...p, itemId: item.id, createdById: user.id } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "catalog.price_added", entityType: "CatalogItem", entityId: item.id, details: { partNo: item.supplierPartNo, price: p.price, currency: p.currencyCode } });
  revalidatePath("/catalog", "layout");
  go(`/catalog/${item.id}`, { msg: "The new price is saved." });
  return {};
}

export async function switchItem(formData: FormData) {
  const user = await requireBuyer(), id = str(formData, "id"), isAvailable = formData.get("to") === "on";
  const done = await db.catalogItem.updateMany({ where: { id, tenantId: user.tenantId }, data: { isAvailable, offByImportId: null } });
  if (!done.count) return go("/catalog");
  await audit({ tenantId: user.tenantId, userId: user.id, action: isAvailable ? "catalog.item_on" : "catalog.item_off", entityType: "CatalogItem", entityId: id });
  revalidatePath("/catalog", "layout");
  go(`/catalog/${id}`, { msg: isAvailable ? "The item is available again." : "The item is marked as not available. Buyers no longer find it." });
}

// ---- Basket ----

const MAX_BASKET = 1000;
export async function addToBasket(itemId: string, quantity: number): Promise<{ error?: string; warnings?: string[]; total?: number }> {
  const user = await requireUser(), qty = Math.round(Number(quantity) * 1e4) / 1e4, buyer = canUseCatalog(user);
  if (!canShop(user)) return { error: "You cannot order from the catalog." };
  if (!(qty > 0) || qty > 1e9) return { error: "Enter a quantity above 0." };
  const companyId = shopMembership(user).companyId, [offer] = buyer ? await loadOffers(user.tenantId, companyId, [String(itemId)]) : await shopOffers(user.tenantId, companyId, [String(itemId)]);
  if (!offer) return { error: buyer ? "This item no longer exists." : "This product is no longer available." };
  if (!offer.available) return { error: "This item is no longer available." };
  if ((await db.catalogBasketItem.count({ where: { userId: user.id } })) >= MAX_BASKET) return { error: `The basket is full (${n(MAX_BASKET)} items). ${buyer ? "Create the draft POs first." : "Send your request first."}` };
  const row = await db.catalogBasketItem.upsert({ where: { userId_itemId: { userId: user.id, itemId: offer.itemId } }, create: { userId: user.id, itemId: offer.itemId, quantity: qty }, update: { quantity: { increment: qty } } });
  revalidatePath("/catalog", "layout");
  return { warnings: offerWarnings(offer, Number(row.quantity)), total: Number(row.quantity) };
}

export async function changeBasket(formData: FormData) {
  const user = await requireBuyer(), company = str(formData, "companyId"), back: Record<string, string> = company ? { company } : {};
  const remove = str(formData, "remove");
  if (remove === "all") await db.catalogBasketItem.deleteMany({ where: { userId: user.id } });
  else if (remove) await db.catalogBasketItem.deleteMany({ where: { userId: user.id, id: remove } });
  // The quantities typed in the other rows are kept as well.
  let bad = false;
  if (remove !== "all") for (const [k, v] of formData.entries()) if (k.startsWith("q_") && k !== `q_${remove}`) {
    const qty = positive(String(v).trim());
    if (qty === null || qty > 1e9) { bad = true; continue; }
    await db.catalogBasketItem.updateMany({ where: { userId: user.id, id: k.slice(2), quantity: { not: qty } }, data: { quantity: qty } });
  }
  revalidatePath("/catalog", "layout");
  if (bad) return go("/catalog/basket", { ...back, error: "Enter a quantity above 0. To take an item out, click Remove." });
  const order = str(formData, "order");
  if (!order) return go("/catalog/basket", back);
  const mine = catalogCompanies(user), companyId = company || mine[0].id;
  if (!mine.some((c) => c.id === companyId)) return go("/catalog/basket", { error: "Choose a company." });
  const r = await createDraftPos(user, companyId, order === "all" ? null : order);
  if ("error" in r) return go("/catalog/basket", { ...back, error: r.error! });
  revalidatePath("/purchase-orders");
  if (r.made!.length === 1) return go(`/purchase-orders/${r.made![0].id}`, { msg: `${r.made![0].number} created as a draft from your basket. Click Edit to add the delivery date and tax.` });
  go("/catalog/basket", { ...back, made: r.made!.map((p) => p.id).join(",") });
}

// Search from inside a PO: only items of the PO's supplier.
export async function findForPo(companyId: string, supplierId: string, q: string): Promise<Offer[]> {
  const user = await requireBuyer();
  if (!catalogCompanies(user).some((c) => c.id === companyId)) return [];
  const rows = await db.catalogItem.findMany({ where: catalogWhere(user.tenantId, { q: String(q).slice(0, 200), supplier: String(supplierId) }), orderBy: { supplierPartNo: "asc" }, take: 25, select: { id: true } });
  return loadOffers(user.tenantId, companyId, rows.map((r) => r.id));
}
