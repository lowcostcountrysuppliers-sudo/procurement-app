import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { formatDate, today } from "@/lib/dates";
import { unpackRows } from "@/lib/spend-import";
import { plain } from "@/lib/spend-parse";
import { searchText } from "@/lib/catalog";
import { mfrKey, partKey, readUnit, type Tier } from "@/lib/catalog-shared";
import { CATALOG_FIELDS, readPriceList, type CatalogOptions, type PriceRow } from "@/lib/catalog-parse";
import type { Prisma } from "@/generated/prisma/client";

export const MAX_ITEMS = 50_000;
export const MAX_LIST_MB = 20;

type Item = Prisma.CatalogItemGetPayload<object>;
type Price = { price: number; currencyCode: string; breaks: Tier[]; validFrom: Date; validTo: Date | null };
export type Change = { item: Item; row: PriceRow; old: Price | null; percent: number | null; unitFrom: string | null; large: boolean };
type Imp = { tenantId: string; supplierId: string; fileName: string; headerRow: number; data: Uint8Array | null; options: unknown };
export type Dates = { from: Date; to: Date | null };

const sameTiers = (a: Tier[], b: Tier[]) => a.length === b.length && a.every((t, i) => t.qty === b[i].qty && t.price === b[i].price);

// Compares the file with the items of this supplier. Used for the check page and again when saving.
export async function checkPriceList(imp: Imp, dates: Dates = { from: today(), to: null }) {
  const options = imp.options as CatalogOptions, now = today();
  const { rows, nums } = await unpackRows(imp.data);
  const head = rows[imp.headerRow] ?? [], body = rows.slice(imp.headerRow + 1);
  const [currencyRows, supplier, categories, items, priceRows, tenant] = await Promise.all([
    db.currency.findMany({ select: { code: true }, orderBy: { code: "asc" } }),
    db.supplier.findFirstOrThrow({ where: { id: imp.supplierId, tenantId: imp.tenantId }, select: { id: true, name: true, currencyCode: true } }),
    db.category.findMany({ where: { tenantId: imp.tenantId, isActive: true }, select: { id: true, code: true, name: true } }),
    db.catalogItem.findMany({ where: { tenantId: imp.tenantId, supplierId: imp.supplierId } }),
    db.catalogPrice.findMany({ where: { item: { tenantId: imp.tenantId, supplierId: imp.supplierId } }, orderBy: [{ validFrom: "desc" }, { createdAt: "desc" }], select: { itemId: true, price: true, currencyCode: true, breaks: true, validFrom: true, validTo: true } }),
    db.tenant.findUniqueOrThrow({ where: { id: imp.tenantId }, select: { catalogChangePct: true } }),
  ]);
  const read = readPriceList(head, body, nums.slice(imp.headerRow + 1), options, /\.(csv|txt)$/i.test(imp.fileName), new Set(currencyRows.map((c) => c.code)), supplier.currencyCode);
  const hasPrices = read.prices.base !== undefined, limit = Number(tenant.catalogChangePct);
  // Without prices the file can still complete existing items, for example with ERP part numbers.
  const extra = CATALOG_FIELDS.some((f) => !["partNo", "price", "currency", "perQty", "fromQty", "validFrom", "validTo"].includes(f.key) && options.columns[f.key] !== undefined);
  const missing = [...(options.columns.partNo === undefined ? ["supplier part number"] : []), ...(!hasPrices && !extra ? ["unit price"] : [])];

  const prices = new Map<string, Price[]>();
  for (const p of priceRows) prices.set(p.itemId, [...(prices.get(p.itemId) ?? []), { price: Number(p.price), currencyCode: p.currencyCode, breaks: p.breaks as Tier[], validFrom: p.validFrom, validTo: p.validTo }]);
  const byKey = new Map(items.map((i) => [i.partKey, i])), byCategory = new Map<string, string>();
  for (const c of [...categories].reverse()) { byCategory.set(plain(c.name), c.id); byCategory.set(plain(`${c.code} ${c.name}`), c.id); }
  for (const c of categories) byCategory.set(plain(c.code), c.id);
  const categoryOf = (v: string | null) => (v ? byCategory.get(plain(v)) ?? null : null);

  const problems = [...read.problems], fresh: PriceRow[] = [], changes: Change[] = [], updates: { item: Item; row: PriceRow; reprice: boolean }[] = [], unknown = new Set<string>();
  let same = 0;
  // A price that began in the past counts from today, otherwise a newer stored price would still win.
  const startOf = (r: PriceRow) => { const d = r.validFrom ?? dates.from; return d < now ? now : d; };
  const endOf = (r: PriceRow) => r.validTo ?? dates.to;
  for (const r of missing.length ? [] : read.items) {
    const item = byKey.get(r.key), ended = r.price !== null && r.validTo && r.validTo < now ? `${r.partNo}: the price already ended on ${formatDate(r.validTo)}` : null;
    if (r.category && !categoryOf(r.category)) unknown.add(r.category);
    if (!item) {
      if (!hasPrices) problems.push({ row: r.row, message: `${r.partNo} is not in the catalog of ${supplier.name}, and the file has no prices` });
      else if (!r.description) problems.push({ row: r.row, message: `${r.partNo} is new and has no description` });
      else if (ended) problems.push({ row: r.row, message: ended });
      else fresh.push(r);
      continue;
    }
    const old = prices.get(item.id)?.find((p) => p.validFrom <= startOf(r)) ?? null;
    const unitFrom = r.unit && readUnit(item.unit) !== r.unit ? item.unit : null;
    const priceMoved = r.price !== null && (!old || old.price !== r.price || old.currencyCode !== r.currency || !sameTiers(old.breaks, r.tiers));
    const reprice = priceMoved || (r.price !== null && old?.validTo?.getTime() !== endOf(r)?.getTime());
    const next = merge(item, r, categoryOf(r.category));
    const edited = (hasPrices && !item.isAvailable) || Object.keys(next).length > 0;
    if (reprice && ended) { problems.push({ row: r.row, message: ended }); continue; }
    if (priceMoved) {
      const percent = old && old.currencyCode === r.currency && !unitFrom ? (r.price! / old.price - 1) * 100 : null;
      changes.push({ item, row: r, old, percent, unitFrom, large: percent === null ? !!old : Math.abs(percent) >= limit });
    }
    if (reprice || edited) updates.push({ item, row: r, reprice }); else same++;
  }
  changes.sort((a, b) => Number(b.large) - Number(a.large) || (b.percent === null ? Infinity : Math.abs(b.percent)) - (a.percent === null ? Infinity : Math.abs(a.percent)));
  problems.sort((a, b) => a.row - b.row);
  const inFile = new Set(read.items.map((r) => r.key));
  // A row with a problem is in the file too, so its item is not offered for switching off.
  const partCol = options.columns.partNo;
  if (partCol !== undefined) for (const r of body) if (r[partCol]) inFile.add(partKey(r[partCol]));
  const absent = hasPrices && !missing.length ? items.filter((i) => i.isAvailable && !inFile.has(i.partKey)) : [];
  return {
    options, head, sample: body.filter((r) => partCol === undefined || r[partCol]).slice(0, 3), currencies: currencyRows.map((c) => c.code), supplier, missing, hasPrices, limit, read, problems, fresh, changes, updates, same, absent,
    unknownCategories: [...unknown], existing: items.length, categoryOf, startOf, endOf,
  };
}

// What the file changes on an existing item. Empty cells never delete anything, so ERP part numbers stay.
function merge(item: Item, r: PriceRow, categoryId: string | null) {
  type Texts = "erpPartNo" | "description" | "unit" | "manufacturer" | "manufacturerPartNo" | "categoryId" | "link" | "imageUrl";
  const out: Partial<Record<Texts, string> & Record<"minQty" | "packSize" | "leadTimeDays", number>> = {};
  const put = <K extends keyof typeof out>(k: K, v: (typeof out)[K] | null) => { const old = item[k]; if (v != null && v !== (old !== null && typeof old === "object" ? Number(old) : old)) out[k] = v; };
  put("erpPartNo", r.erpPartNo); put("description", r.description); put("manufacturer", r.manufacturer); put("manufacturerPartNo", r.manufacturerPartNo); put("categoryId", categoryId);
  put("minQty", r.minQty === null ? null : Math.round(r.minQty * 1e4) / 1e4); put("packSize", r.packSize === null ? null : Math.round(r.packSize * 1e4) / 1e4); put("leadTimeDays", r.leadTimeDays); put("link", r.link); put("imageUrl", r.picture);
  if (r.unit && readUnit(item.unit) !== r.unit) out.unit = r.unit;
  return out;
}

const chunks = <T,>(list: T[], n = 1000) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));

// Writes a checked price list. Returns false when it was saved or cancelled in the meantime.
export async function writePriceList(imp: Imp & { id: string }, c: Awaited<ReturnType<typeof checkPriceList>>, userId: string, switchOff: boolean) {
  const { tenantId, supplierId } = imp, importId = imp.id;
  const price = (itemId: string, r: PriceRow, isNew: boolean) => ({
    itemId, price: r.price!, currencyCode: r.currency!, breaks: r.tiers as unknown as Prisma.InputJsonValue, validFrom: isNew ? r.validFrom ?? c.startOf(r) : c.startOf(r), validTo: c.endOf(r), importId, createdById: userId,
  });
  const newItems = c.fresh.map((r) => {
    const i = { supplierPartNo: r.partNo, erpPartNo: r.erpPartNo, description: r.description!, manufacturer: r.manufacturer, manufacturerPartNo: r.manufacturerPartNo };
    return { id: randomUUID(), tenantId, supplierId, ...i, partKey: r.key, ...keys(i), unit: r.unit ?? c.options.unit ?? "pcs", categoryId: c.categoryOf(r.category), minQty: r.minQty, packSize: r.packSize, leadTimeDays: r.leadTimeDays, link: r.link, imageUrl: r.picture, importId };
  });
  const edits = c.updates.map(({ item, row }) => {
    const n = { ...item, ...merge(item, row, c.categoryOf(row.category)) };
    return { id: item.id, erpPartNo: n.erpPartNo, description: n.description, unit: n.unit, manufacturer: n.manufacturer, manufacturerPartNo: n.manufacturerPartNo, categoryId: n.categoryId, minQty: n.minQty, packSize: n.packSize, leadTimeDays: n.leadTimeDays, link: n.link, imageUrl: n.imageUrl, ...keys(n) };
  });
  const newPrices = [...c.fresh.map((r, i) => price(newItems[i].id, r, true)), ...c.updates.filter((u) => u.reprice).map((u) => price(u.item.id, u.row, false))];
  const off = switchOff ? c.absent.map((i) => i.id) : [];
  return db.$transaction(async (tx) => {
    const mine = await tx.catalogImport.updateMany({
      where: { id: importId, status: "CHECKING" },
      data: { status: "SAVED", savedAt: new Date(), data: null, file: null, added: newItems.length, priced: c.changes.length, updated: c.updates.length - c.changes.length, switchedOff: off.length, problems: c.problems.length },
    });
    if (!mine.count) return false;
    for (const part of chunks(newItems)) await tx.catalogItem.createMany({ data: part });
    for (const part of chunks(edits)) await tx.$executeRaw`
      UPDATE "CatalogItem" i SET "erpPartNo" = x."erpPartNo", "erpKey" = x."erpKey", "description" = x."description", "unit" = x."unit", "manufacturer" = x."manufacturer", "manufacturerPartNo" = x."manufacturerPartNo", "mfrKey" = x."mfrKey",
        "categoryId" = x."categoryId", "minQty" = x."minQty", "packSize" = x."packSize", "leadTimeDays" = x."leadTimeDays", "link" = x."link", "imageUrl" = x."imageUrl", "searchText" = x."searchText", "isAvailable" = i."isAvailable" OR ${c.hasPrices}, "offByImportId" = CASE WHEN ${c.hasPrices} THEN NULL ELSE i."offByImportId" END, "updatedAt" = now()
      FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS x("id" text, "erpPartNo" text, "erpKey" text, "description" text, "unit" text, "manufacturer" text, "manufacturerPartNo" text, "mfrKey" text, "categoryId" text, "minQty" numeric, "packSize" numeric, "leadTimeDays" int, "link" text, "imageUrl" text, "searchText" text)
      WHERE i."id" = x."id" AND i."tenantId" = ${tenantId}`;
    for (const part of chunks(newPrices)) await tx.catalogPrice.createMany({ data: part });
    if (off.length) await tx.catalogItem.updateMany({ where: { tenantId, id: { in: off } }, data: { isAvailable: false, offByImportId: importId } });
    return true;
  }, { timeout: 120_000, maxWait: 10_000 });
}

export const keys = (i: { supplierPartNo: string; erpPartNo: string | null; description: string; manufacturer: string | null; manufacturerPartNo: string | null }) => ({
  erpKey: i.erpPartNo ? partKey(i.erpPartNo) : null, mfrKey: (i.manufacturerPartNo && mfrKey(i.manufacturerPartNo)) || null, searchText: searchText(i),
});
