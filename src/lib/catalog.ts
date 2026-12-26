import "server-only";
import { db } from "@/lib/db";
import { shipToOf, usesSalesTax } from "@/lib/tax";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { isoDate, today } from "@/lib/dates";
import { plain } from "@/lib/spend-parse";
import { partKey, priceAt, readUnit, unitPrice, type Offer, type Tier } from "@/lib/catalog-shared";
import { lineTotals, nextPoNumber } from "@/lib/po";
import { audit } from "@/lib/audit";
import type { Prisma, Supplier } from "@/generated/prisma/client";

// The catalog is for the people who order: buyers and company admins.
export const canUseCatalog = (u: CurrentUser) => moduleOn(u.tenant, "catalog") && hasPermission(u, "po.manage");
export const catalogCompanies = (u: CurrentUser) => u.memberships.filter((m) => hasPermission(u, "po.manage", m.companyId)).map((m) => m.company).filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i);
// The shop is for everyone: employees send what they need to their manager, buyers and admins order themselves.
export const canShop = (u: CurrentUser) => moduleOn(u.tenant, "catalog") && moduleOn(u.tenant, "purchase_orders") && u.memberships.length > 0;
export const shopMembership = (u: CurrentUser) => (canUseCatalog(u) && u.memberships.find((m) => hasPermission(u, "po.manage", m.companyId))) || u.memberships[0];
export const BUYABLE = ["ACTIVE", "DRAFT"] as const; // suppliers that can receive POs

export const searchText = (i: { supplierPartNo: string; erpPartNo?: string | null; description: string; manufacturer?: string | null; manufacturerPartNo?: string | null }) =>
  plain([i.supplierPartNo, i.erpPartNo, i.description, i.manufacturer, i.manufacturerPartNo].filter(Boolean).join(" ")).replace(/\s+/g, " ").slice(0, 1500);

export type CatalogFilter = { q?: string; supplier?: string; category?: string; show?: string };
export function catalogWhere(tenantId: string, f: CatalogFilter): Prisma.CatalogItemWhereInput {
  const words = plain(f.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8), raw = (f.q ?? "").trim().split(/\s+/);
  return {
    tenantId,
    supplier: { status: { in: [...BUYABLE] } },
    ...(f.supplier ? { supplierId: f.supplier } : {}),
    ...(f.category ? { categoryId: f.category === "none" ? null : f.category } : {}),
    ...(f.show === "off" ? { isAvailable: false } : { isAvailable: true }),
    ...(f.show === "noerp" ? { erpKey: null } : {}),
    AND: words.map((w, i) => ({ OR: [
      { searchText: { contains: w } },
      { supplier: { name: { contains: raw[i] ?? w, mode: "insensitive" as const } } },
      { category: { is: { OR: [{ name: { contains: raw[i] ?? w, mode: "insensitive" as const } }, { code: { equals: raw[i] ?? w, mode: "insensitive" as const } }] } } },
    ] })),
  };
}

type PriceRow = { itemId: string; price: string; currencyCode: string; breaks: Tier[]; validFrom: Date; validTo: Date | null };
// The price that applies on a day, per item.
async function pricesOn(itemIds: string[], day: Date) {
  const rows = itemIds.length ? await db.$queryRaw<PriceRow[]>`
    SELECT DISTINCT ON ("itemId") "itemId", "price"::text AS "price", "currencyCode", "breaks", "validFrom", "validTo" FROM "CatalogPrice"
    WHERE "itemId" = ANY(${itemIds}) AND "validFrom" <= ${isoDate(day)}::date ORDER BY "itemId", "validFrom" DESC, "createdAt" DESC` : [];
  return new Map(rows.map((r) => [r.itemId, r]));
}

// Signed contracts of these suppliers that are running today and have a price for these numbers.
async function contractPrices(companyId: string, supplierIds: string[], keys: Set<string>, day: Date) {
  const rows = await db.contractItem.findMany({
    where: { itemCode: { not: null }, contract: { companyId, supplierId: { in: supplierIds }, status: "ACTIVE" }, OR: [{ validUntil: null }, { validUntil: { gte: day } }] },
    select: { itemCode: true, unit: true, price: true, currencyCode: true, minQty: true, contract: { select: { number: true, supplierId: true, currencyCode: true, startDate: true, endDate: true, evergreen: true, autoRenew: true } } },
  });
  const out = new Map<string, { number: string; currency: string; unit: string; qty: number; price: number }[]>();
  for (const r of rows) {
    const c = r.contract, key = partKey(r.itemCode!);
    if (!keys.has(key) || (c.startDate && c.startDate > day) || (c.endDate && c.endDate < day && !c.evergreen && !c.autoRenew)) continue;
    const k = `${c.supplierId}|${key}`;
    out.set(k, [...(out.get(k) ?? []), { number: c.number, currency: r.currencyCode ?? c.currencyCode, unit: readUnit(r.unit), qty: Number(r.minQty ?? 0), price: Number(r.price) }]);
  }
  return out;
}

// Items with today's prices, in the order of the ids.
export async function loadOffers(tenantId: string, companyId: string, ids: string[], day = today()): Promise<Offer[]> {
  if (!ids.length) return [];
  const [items, prices] = await Promise.all([db.catalogItem.findMany({ where: { tenantId, id: { in: ids } }, include: { supplier: { select: { name: true, isPreferred: true } } } }), pricesOn(ids, day)]);
  const none = items.filter((i) => !prices.has(i.id)).map((i) => i.id);
  const [contracts, later] = await Promise.all([
    contractPrices(companyId, [...new Set(items.map((i) => i.supplierId))], new Set(items.flatMap((i) => [i.partKey, i.erpKey].filter((x): x is string => !!x))), day),
    none.length ? db.catalogPrice.groupBy({ by: ["itemId"], where: { itemId: { in: none }, validFrom: { gt: day } }, _min: { validFrom: true } }) : [],
  ]);
  const byId = new Map(items.map((i) => {
    const p = prices.get(i.id), all = [...(contracts.get(`${i.supplierId}|${i.partKey}`) ?? []), ...(i.erpKey && i.erpKey !== i.partKey ? contracts.get(`${i.supplierId}|${i.erpKey}`) ?? [] : [])];
    // Without a list price the contract alone decides the currency.
    const currency = p?.currencyCode ?? all.find((x) => x.unit === readUnit(i.unit))?.currency ?? null;
    const fits = all.filter((x) => x.currency === currency && x.unit === readUnit(i.unit)), number = fits[0]?.number, other = all.find((x) => !fits.includes(x));
    const offer: Offer = {
      itemId: i.id, supplierId: i.supplierId, supplierName: i.supplier.name, supplierPartNo: i.supplierPartNo, erpPartNo: i.erpPartNo, description: i.description, unit: i.unit, categoryId: i.categoryId,
      manufacturer: i.manufacturer, manufacturerPartNo: i.manufacturerPartNo, link: i.link, imageUrl: i.imageUrl, preferred: i.isPreferred || i.supplier.isPreferred, available: i.isAvailable,
      currency, price: p ? Number(p.price) : null, breaks: p?.breaks ?? [], startsOn: isoDate(later.find((x) => x.itemId === i.id)?._min.validFrom) || null,
      validTo: isoDate(p?.validTo) || null, expired: !!p?.validTo && p.validTo < day,
      contract: number ? { number, tiers: fits.filter((x) => x.number === number).map((x) => ({ qty: x.qty, price: x.price })) } : null,
      contractNote: !number && other ? `Contract ${other.number} has a price of ${unitPrice(other.price, other.currency)} per ${other.unit}. Please compare it yourself.` : null,
      minQty: i.minQty === null ? null : Number(i.minQty), packSize: i.packSize === null ? null : Number(i.packSize), leadTimeDays: i.leadTimeDays,
    };
    return [i.id, offer];
  }));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

// Before a PO is saved: checks the link of each line to the catalog and notes the catalog price of that quantity, so the approver can compare.
export async function catalogOnLines<L extends { catalogItemId?: string | null; supplierPartNo?: string | null; uom: string; quantity: number }>(tenantId: string, companyId: string, supplierId: string, currency: string, lines: L[]) {
  const offers = new Map((await loadOffers(tenantId, companyId, [...new Set(lines.flatMap((l) => l.catalogItemId ?? []))])).map((o) => [o.itemId, o]));
  return lines.map((l) => {
    const o = l.catalogItemId ? offers.get(l.catalogItemId) : undefined;
    if (!o || o.supplierId !== supplierId || partKey(l.supplierPartNo ?? "") !== partKey(o.supplierPartNo) || l.uom !== o.unit) return { ...l, catalogItemId: null, catalogPrice: null, catalogContract: null };
    const p = o.currency === currency ? priceAt(o, l.quantity) : null;
    return { ...l, catalogPrice: p?.price ?? null, catalogContract: p?.contract ?? null };
  });
}

// ---- Basket ----

export async function basketOf(user: CurrentUser, companyId: string) {
  const rows = await db.catalogBasketItem.findMany({ where: { userId: user.id, item: { tenantId: user.tenantId } }, orderBy: { createdAt: "asc" } });
  const offers = new Map((await loadOffers(user.tenantId, companyId, rows.map((r) => r.itemId))).map((o) => [o.itemId, o]));
  const suppliers = new Map((await db.supplier.findMany({ where: { tenantId: user.tenantId, id: { in: [...new Set([...offers.values()].map((o) => o.supplierId))] } } })).map((s) => [s.id, s]));
  const allowed: readonly string[] = canUseCatalog(user) ? BUYABLE : ["ACTIVE"];
  // One group is one PO: the same supplier and currency.
  const groups = new Map<string, { supplier: NonNullable<ReturnType<typeof suppliers.get>>; currency: string | null; blocked: string | null; lines: { id: string; qty: number; offer: Offer; price: ReturnType<typeof priceAt> }[] }>();
  for (const r of rows) {
    const offer = offers.get(r.itemId), supplier = offer && suppliers.get(offer.supplierId);
    if (!offer || !supplier) continue;
    const key = `${supplier.id}|${offer.currency}`, qty = Number(r.quantity);
    const g = groups.get(key) ?? { supplier, currency: offer.currency, blocked: null, lines: [] };
    g.lines.push({ id: r.id, qty, offer, price: priceAt(offer, qty) });
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.blocked = !allowed.includes(g.supplier.status) ? `${g.supplier.name} is ${g.supplier.status.toLowerCase()} and cannot receive POs.`
      : g.lines.some((l) => !l.price) ? "Remove the items without a price first." : g.lines.length > 500 ? "A PO can have at most 500 lines. Remove some items first." : null;
  }
  return [...groups].map(([key, g]) => ({ key, ...g })).sort((a, b) => a.supplier.name.localeCompare(b.supplier.name));
}

type DraftLine = { itemNo: string | null; supplierPartNo: string; description: string; uom: string; quantity: number; unitPrice: number; categoryId: string | null; catalogItemId: string | null; catalogPrice: number | null; catalogContract: string | null; dueDate?: Date | null };
type Draft = { supplier: Supplier; currency: string; buyerId: string; departmentId: string | null; lines: DraftLine[]; shipTo?: string | null; requestId?: string; internalNotes?: string };

// Makes draft POs from catalog items, with the same defaults as a PO made by hand.
export async function draftPoMaker(tenantId: string, companyId: string) {
  const company = await db.company.findFirstOrThrow({ where: { id: companyId, tenantId }, include: { termsTemplates: { where: { isActive: true } }, glAccounts: { where: { isActive: true } }, deliveryAddresses: { where: { isActive: true } } } });
  const categories = new Map((await db.category.findMany({ where: { tenantId, isActive: true } })).map((c) => [c.id, c]));
  const terms = new Set((await db.paymentTerm.findMany({ where: { tenantId }, select: { id: true } })).map((x) => x.id));
  return async (tx: Prisma.TransactionClient, d: Draft) => {
    const s = d.supplier, shipTo = d.shipTo ?? company.defaultShipTo;
    // USA: a saved address gives the sales tax. The buyer changes it on the draft for goods that are free of tax.
    const place = usesSalesTax(company.countryCode) ? company.deliveryAddresses.find((a) => shipToOf(a).trim() === shipTo?.replace(/\r\n/g, "\n").trim()) : undefined;
    const { lines, net, tax, gross } = lineTotals(d.lines.map((l) => {
      const cat = l.categoryId ? categories.get(l.categoryId) : undefined;
      return { ...l, categoryId: cat?.id ?? null, taxRate: Number(place?.taxRate ?? 0), glAccountId: (cat?.glCode && company.glAccounts.find((x) => x.code === cat.glCode)?.id) || null };
    }));
    const po = await tx.purchaseOrder.create({
      data: {
        tenantId, companyId, supplierId: s.id, number: await nextPoNumber(tx, companyId), buyerId: d.buyerId, createdById: d.buyerId, currencyCode: d.currency, orderDate: today(), shipTo, deliveryAddressId: place?.id ?? null,
        paymentTermId: s.paymentTermId && terms.has(s.paymentTermId) ? s.paymentTermId : null, incoterm: s.incoterm, incotermPlace: s.incotermPlace,
        termsTemplateId: (company.termsTemplates.find((x) => x.id === s.termsTemplateId) ?? company.termsTemplates.find((x) => x.isDefault))?.id ?? null,
        departmentId: d.departmentId, requestId: d.requestId, internalNotes: d.internalNotes, netTotal: net, taxTotal: tax, grossTotal: gross,
        lines: { create: lines.map((l, i) => ({ ...l, lineNo: (i + 1) * 10 })) },
      },
      select: { id: true, number: true },
    });
    return { ...po, net };
  };
}

// One draft PO per supplier and currency.
export async function createDraftPos(user: CurrentUser, companyId: string, only: string | null) {
  const all = (await basketOf(user, companyId)).filter((g) => !only || g.key === only), t = user.tenantId;
  const ready = all.filter((g) => !g.blocked);
  if (!ready.length) return { error: all[0]?.blocked ?? "Your basket is empty." };
  const makePo = await draftPoMaker(t, companyId), departmentId = user.memberships.find((m) => m.companyId === companyId && m.departmentId)?.departmentId ?? null;
  const made: { id: string; number: string }[] = [];
  for (const g of ready) {
    const lines = g.lines.map(({ offer: o, qty, price }) => ({
      itemNo: o.erpPartNo, supplierPartNo: o.supplierPartNo, description: o.description, uom: o.unit, quantity: qty, unitPrice: price!.price, categoryId: o.categoryId, catalogItemId: o.itemId, catalogPrice: price!.price, catalogContract: price!.contract,
    }));
    const po = await db.$transaction(async (tx) => {
      // A second click finds the items already gone.
      const gone = await tx.catalogBasketItem.deleteMany({ where: { userId: user.id, id: { in: g.lines.map((l) => l.id) } } });
      return gone.count === g.lines.length ? makePo(tx, { supplier: g.supplier, currency: g.currency!, buyerId: user.id, departmentId, lines }) : null;
    });
    if (!po) continue;
    made.push(po);
    await audit({ tenantId: t, userId: user.id, action: "po.created", entityType: "PurchaseOrder", entityId: po.id, details: { number: po.number, net: po.net, from: "catalog" } });
  }
  return made.length ? { made } : { error: "These items were already ordered. Look under Purchase orders." };
}
