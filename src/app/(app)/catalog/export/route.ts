import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { canUseCatalog, catalogCompanies, catalogWhere, loadOffers } from "@/lib/catalog";
import { XLSX_MIME, toXlsx, type Cell } from "@/lib/xlsx-write";
import type { Offer } from "@/lib/catalog-shared";

// The items of the current search. The headings are the ones the upload knows, so the file can be completed and uploaded again.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || !canUseCatalog(user)) return new Response("Not allowed", { status: 403 });
  const q = Object.fromEntries(new URL(request.url).searchParams), t = user.tenantId;
  const rows = await db.catalogItem.findMany({ where: catalogWhere(t, q), orderBy: [{ supplier: { name: "asc" } }, { partKey: "asc" }], take: 100_000, select: { id: true, category: { select: { name: true } } } });
  const offers: Offer[] = [], company = catalogCompanies(user)[0].id, category = new Map(rows.map((r) => [r.id, r.category?.name ?? null]));
  for (let i = 0; i < rows.length; i += 5000) offers.push(...await loadOffers(t, company, rows.slice(i, i + 5000).map((r) => r.id)));
  const tiers = [...new Set(offers.flatMap((o) => o.breaks.map((b) => b.qty)))].sort((a, b) => a - b).slice(0, 50), date = (iso: string | null) => (iso ? new Date(iso) : null);
  const columns: [string, number, (o: Offer) => Cell][] = [
    ["Supplier", 28, (o) => o.supplierName], ["Supplier part number", 22, (o) => o.supplierPartNo], ["ERP part number", 18, (o) => o.erpPartNo], ["Description", 45, (o) => o.description], ["Unit price", 12, (o) => o.price], ["Currency", 10, (o) => (o.price === null ? null : o.currency)], ["Unit", 8, (o) => o.unit],
    ...tiers.map((n): [string, number, (o: Offer) => Cell] => [`Price from ${n.toLocaleString("en-GB", { useGrouping: false })} pcs`, 20, (o) => o.breaks.find((b) => b.qty === n)?.price ?? null]),
    ["Minimum order quantity", 24, (o) => o.minQty], ["Pack size", 12, (o) => o.packSize], ["Delivery time (days)", 20, (o) => o.leadTimeDays], ["Category", 20, (o) => category.get(o.itemId) ?? null], ["Manufacturer", 20, (o) => o.manufacturer], ["Manufacturer part number", 26, (o) => o.manufacturerPartNo],
    ["Price valid until", 18, (o) => date(o.validTo)], ["Link", 30, (o) => o.link], ["Picture", 30, (o) => o.imageUrl], ["Contract", 14, (o) => o.contract?.number ?? null], ["Contract price", 16, (o) => o.contract?.tiers[0].price ?? null],
  ];
  const data = await toXlsx("Catalog", [columns.map((c) => c[0]), ...offers.map((o) => columns.map((c) => c[2](o)))], columns.map((c) => c[1]));
  return fileResponse({ data, mime: XLSX_MIME, fileName: "catalog.xlsx" });
}
