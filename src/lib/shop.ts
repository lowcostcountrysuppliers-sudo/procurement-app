import "server-only";
import { db } from "@/lib/db";
import { isoDate, today } from "@/lib/dates";
import { plain } from "@/lib/spend-parse";
import { partKey, priceAt, startQty, type Offer } from "@/lib/catalog-shared";
import { loadOffers } from "@/lib/catalog";
import { toCompanyCurrency } from "@/lib/po";
import { Prisma } from "@/generated/prisma/client";

export const SHOP_PAGE = 24;
export const SORTS = { "": "Preferred first", price: "Lowest price first", name: "Name A to Z", delivery: "Fastest delivery" } as const;
export type ShopFilter = { q: string; category: string; suppliers: string[]; preferred: boolean; contract: boolean; picture: boolean; min: number | null; max: number | null; days: number | null; sort: string };

type Params = Record<string, string | string[] | undefined>;
export function readFilter(sp: Params): ShopFilter {
  const one = (k: string) => String([sp[k]].flat()[0] ?? "").slice(0, 200), num = (k: string) => { const v = Number(one(k).replace(",", ".")); return one(k) && Number.isFinite(v) && v >= 0 && v < 1e12 ? v : null; };
  return {
    q: one("q"), category: one("category"), suppliers: [sp.supplier].flat().filter((x): x is string => !!x).slice(0, 50), preferred: !!one("preferred"), contract: !!one("contract"), picture: !!one("picture"),
    min: num("min"), max: num("max"), days: num("days"), sort: one("sort") in SORTS ? one("sort") : "",
  };
}

// What employees may see of an offer: that a contract gives the price, not which one.
export const forShop = (o: Offer): Offer => ({ ...o, contractNote: null, contract: o.contract && { ...o.contract, number: "yes" } });

// Today's value of one unit of each currency in the company currency. Currencies without a rate are left out.
export async function ratesTo(company: string, codes: Iterable<string>) {
  const list = await Promise.all([...new Set(codes)].map(async (c) => [c, await toCompanyCurrency(1, c, company)] as const));
  return Object.fromEntries(list.filter((x): x is [string, number] => x[1] !== null)) as Record<string, number>;
}

// Items with a running contract price, with that price for the quantity the shop proposes.
async function contractItems(tenantId: string, companyId: string) {
  const items = await db.contractItem.findMany({ where: { itemCode: { not: null }, contract: { companyId, status: "ACTIVE" } }, select: { itemCode: true, contract: { select: { supplierId: true } } } });
  if (!items.length) return [];
  const keys = [...new Set(items.map((i) => partKey(i.itemCode!)))], supplierId = { in: [...new Set(items.map((i) => i.contract.supplierId))] };
  const rows = await db.catalogItem.findMany({ where: { tenantId, isAvailable: true, supplierId, OR: [{ partKey: { in: keys } }, { erpKey: { in: keys } }] }, select: { id: true } });
  return (await loadOffers(tenantId, companyId, rows.map((r) => r.id))).flatMap((o) => { const p = priceAt(o, startQty(o)); return p?.contract ? [{ id: o.itemId, price: p.price, currency: o.currency! }] : []; });
}

// Searches the shop: available items of active suppliers that have a price today.
export async function searchShop(tenantId: string, company: { id: string; currencyCode: string }, f: ShopFilter, page: number) {
  const codes = await db.$queryRaw<{ c: string }[]>`SELECT DISTINCT p."currencyCode" AS c FROM "CatalogPrice" p JOIN "CatalogItem" i ON i."id" = p."itemId" WHERE i."tenantId" = ${tenantId}`;
  const contracts = await contractItems(tenantId, company.id), rates = await ratesTo(company.currencyCode, [...codes.map((x) => x.c), ...contracts.map((x) => x.currency)]);
  const words = plain(f.q).trim().split(/\s+/).filter(Boolean).slice(0, 8), raw = f.q.trim().split(/\s+/), like = (w: string) => `%${w.replace(/[\\%_]/g, "\\$&")}%`;
  const text = words.map((w, i) => Prisma.sql`AND (i."searchText" LIKE ${like(w)} OR s."name" ILIKE ${like(raw[i] ?? w)} OR c."name" ILIKE ${like(raw[i] ?? w)})`);
  const found = Prisma.sql`
    WITH found AS (
      SELECT i."id", i."description", i."supplierId", s."name" AS supplier, i."categoryId", i."leadTimeDays" AS days, i."imageUrl" IS NOT NULL AS pic, (i."isPreferred" OR s."isPreferred") AS pref, k."id" IS NOT NULL AS con,
        coalesce(k."price", (SELECT (b->>'price')::numeric FROM jsonb_array_elements(p."breaks") b WHERE (b->>'qty')::numeric <= coalesce(nullif(greatest(i."minQty", i."packSize"), 0), 1) ORDER BY (b->>'qty')::numeric DESC LIMIT 1), p."price") * r."rate" AS own
      FROM "CatalogItem" i JOIN "Supplier" s ON s."id" = i."supplierId" LEFT JOIN "Category" c ON c."id" = i."categoryId"
      LEFT JOIN LATERAL (SELECT "price", "currencyCode", "breaks" FROM "CatalogPrice" WHERE "itemId" = i."id" AND "validFrom" <= ${isoDate(today())}::date ORDER BY "validFrom" DESC, "createdAt" DESC LIMIT 1) p ON true
      LEFT JOIN jsonb_to_recordset(${JSON.stringify(contracts)}::jsonb) AS k("id" text, "price" numeric, "currency" text) ON k."id" = i."id"
      LEFT JOIN jsonb_to_recordset(${JSON.stringify(Object.entries(rates).map(([code, rate]) => ({ code, rate })))}::jsonb) AS r("code" text, "rate" numeric) ON r."code" = coalesce(k."currency", p."currencyCode")
      WHERE i."tenantId" = ${tenantId} AND i."isAvailable" AND s."status" = 'ACTIVE' AND (p."price" IS NOT NULL OR k."id" IS NOT NULL)
        ${f.category ? Prisma.sql`AND i."categoryId" = ${f.category}` : Prisma.empty} ${text.length ? Prisma.join(text, " ") : Prisma.empty}
    )`;
  const only = [
    f.preferred && Prisma.sql`pref`, f.contract && Prisma.sql`con`, f.picture && Prisma.sql`pic`, f.suppliers.length > 0 && Prisma.sql`"supplierId" = ANY(${f.suppliers})`,
    f.min !== null && Prisma.sql`own >= ${f.min}`, f.max !== null && Prisma.sql`own <= ${f.max}`, f.days !== null && Prisma.sql`days <= ${f.days}`,
  ].filter((x): x is Prisma.Sql => !!x), where = only.length ? Prisma.sql`WHERE ${Prisma.join(only, " AND ")}` : Prisma.empty;
  const order = { "": Prisma.sql`pref DESC, con DESC, "description", "id"`, price: Prisma.sql`own NULLS LAST, "description", "id"`, name: Prisma.sql`"description", "id"`, delivery: Prisma.sql`days NULLS LAST, "description", "id"` }[f.sort as keyof typeof SORTS];
  const [rows, bySupplier, categories] = await Promise.all([
    db.$queryRaw<{ id: string; n: number }[]>`${found} SELECT "id", count(*) OVER ()::int AS n FROM found ${where} ORDER BY ${order} LIMIT ${SHOP_PAGE} OFFSET ${(page - 1) * SHOP_PAGE}`,
    db.$queryRaw<{ id: string; name: string; n: number; pref: number; con: number; pic: number }[]>`${found} SELECT "supplierId" AS id, supplier AS name, count(*)::int AS n, (count(*) FILTER (WHERE pref))::int AS pref, (count(*) FILTER (WHERE con))::int AS con, (count(*) FILTER (WHERE pic))::int AS pic FROM found GROUP BY 1, 2 ORDER BY 3 DESC, 2`,
    db.category.findMany({ where: { tenantId, catalogItems: { some: { isAvailable: true, supplier: { status: "ACTIVE" } } } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const sum = (k: "n" | "pref" | "con" | "pic") => bySupplier.reduce((a, x) => a + x[k], 0);
  const facets = { total: sum("n"), preferred: sum("pref"), contract: sum("con"), picture: sum("pic"), suppliers: bySupplier };
  return { offers: (await loadOffers(tenantId, company.id, rows.map((r) => r.id))).map(forShop), total: rows[0]?.n ?? 0, facets, categories };
}

// The same products of other active suppliers: the same ERP or manufacturer part number.
export async function sameProducts(tenantId: string, item: { id: string; erpKey: string | null; mfrKey: string | null }) {
  const same = [...(item.erpKey ? [{ erpKey: item.erpKey }] : []), ...(item.mfrKey ? [{ mfrKey: item.mfrKey }] : [])];
  return same.length ? (await db.catalogItem.findMany({ where: { tenantId, id: { not: item.id }, isAvailable: true, supplier: { status: "ACTIVE" }, OR: same }, take: 10, select: { id: true } })).map((x) => x.id) : [];
}

// Items an employee may buy, out of these ids.
export async function shopOffers(tenantId: string, companyId: string, ids: string[]) {
  const ok = await db.catalogItem.findMany({ where: { tenantId, id: { in: ids }, isAvailable: true, supplier: { status: "ACTIVE" } }, select: { id: true } });
  const allowed = new Set(ok.map((x) => x.id));
  return (await loadOffers(tenantId, companyId, ids.filter((id) => allowed.has(id)))).map(forShop);
}
