// Catalog prices: used by the server and by the purchase order form in the browser.

export type Tier = { qty: number; price: number };
export type Offer = {
  itemId: string; supplierId: string; supplierName: string; supplierPartNo: string; erpPartNo: string | null; description: string; unit: string; categoryId: string | null;
  manufacturer: string | null; manufacturerPartNo: string | null; link: string | null; imageUrl: string | null; preferred: boolean; available: boolean;
  currency: string | null; price: number | null; breaks: Tier[]; // null: no price yet
  startsOn: string | null; // the first price starts later
  validTo: string | null; expired: boolean;
  contract: { number: string; tiers: Tier[] } | null; // signed contract with a price for this item, same currency and unit
  contractNote: string | null; // a contract price that cannot be used
  minQty: number | null; packSize: number | null; leadTimeDays: number | null;
};

const tierFor = (tiers: Tier[], qty: number) => tiers.reduce<Tier | null>((best, t) => (t.qty <= qty && (!best || t.qty >= best.qty) ? t : best), null);

// The price for a quantity: the contract first, then the quantity prices, then the normal price.
export function priceAt(o: Offer, qty: number): { price: number; contract: string | null } | null {
  const c = o.contract && tierFor(o.contract.tiers, qty);
  if (c) return { price: c.price, contract: o.contract!.number };
  if (o.price === null) return null;
  return { price: tierFor(o.breaks, qty)?.price ?? o.price, contract: null };
}

// The quantity to propose: the smallest one the supplier sells.
export const startQty = (o: { minQty: number | null; packSize: number | null }) => Math.max(o.minQty ?? 0, o.packSize ?? 0) || 1;

const n = (v: number) => v.toLocaleString("en-GB", { maximumFractionDigits: 4 });
export const unitPrice = (v: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(v);
const day = (iso: string) => iso.split("-").reverse().join("/");

// What the buyer should know before ordering this quantity.
export function offerWarnings(o: Offer, qty: number): string[] {
  const out: string[] = [], p = priceAt(o, qty);
  if (!o.available) out.push("The supplier no longer offers this item.");
  if (!p) out.push(o.startsOn ? `The price starts on ${day(o.startsOn)}.` : "This item has no price.");
  else if (o.expired && !p.contract) out.push(`The price expired on ${day(o.validTo!)}, so the supplier may change it.`);
  if (qty > 0) {
    if (o.minQty && qty < o.minQty) out.push(`The minimum order quantity is ${n(o.minQty)} ${o.unit}.`);
    // Quantities can have decimals, so the rest of the division is compared with a small tolerance.
    if (o.packSize) { const packs = qty / o.packSize; if (Math.abs(packs - Math.round(packs)) > 1e-6) out.push(`Sold in packs of ${n(o.packSize)} ${o.unit}.`); }
  }
  if (o.contractNote) out.push(o.contractNote);
  return out;
}

export const partKey = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();
export const mfrKey = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");

const UNITS: Record<string, string> = Object.fromEntries("pcs pc pce pcs. piece pieces each ea st stk stck stueck stuck stuk adet ad unit units".split(" ").map((u) => [u, "pcs"]));
// "Stück", "adet" and "EA" are all pieces; other units stay as the supplier writes them. A PO has room for 10 characters.
export function readUnit(raw: string) {
  const v = raw.trim().replace(/\s+/g, " "), key = v.toLowerCase().replace(/ü/g, "u").replace(/\.$/, "");
  return UNITS[key] ?? v.slice(0, 10);
}
