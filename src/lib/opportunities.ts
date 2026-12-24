import "server-only";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { applyFilter, filterQuery, isDearer, isGeneral, itemStats, sumBy, total, type Spend, type SpendFilter, type SpendLine } from "@/lib/spend";
import type { SavingType } from "@/generated/prisma/client";

export const KINDS = {
  contract: { name: "No contract", text: "Agree prices and terms with suppliers you buy a lot from", icon: "!", tone: "red" },
  prices: { name: "Different prices", text: "The same item costs less at another supplier", icon: "⇄", tone: "blue" },
  rise: { name: "Price went up", text: "Ask why, and try to get the old price back", icon: "↗", tone: "amber" },
  bundle: { name: "Many suppliers", text: "Buy a category from fewer suppliers", icon: "≡", tone: "green" },
  terms: { name: "Early payment", text: "Pay later to keep cash in the bank", icon: "€", tone: "green" },
} as const;
export type Kind = keyof typeof KINDS;
export type Draft = { title: string; type: SavingType; supplierId?: string; categoryId?: string; itemNo?: string; currency: string; oldPrice?: number; newPrice?: number; qty?: number };
// value is an estimate per year in the shown currency
export type Opportunity = { key: string; kind: Kind; title: string; detail: string; how: string; value: number; href: string; draft: Draft };

// Opens with this year, or with the largest year when this year has only a few purchases yet.
export function opportunityYear(s: Spend, f: SpendFilter, now = new Date()) {
  if (f.year && f.year !== "all") return f.year;
  const by = sumBy(s.lines, (l) => l.date.getUTCFullYear()), top = [...by].sort((a, b) => b[1] - a[1])[0], current = now.getUTCFullYear();
  return String(!top || (by.get(current) ?? 0) >= top[1] * 0.25 ? current : top[0]);
}

export function findOpportunities(user: CurrentUser, s: Spend, f: SpendFilter, format: { money: (v: number) => string; price: (v: number, currency: string) => string }) {
  const r = applyFilter(s, { ...f, year: opportunityYear(s, f) }), { lines, kept, year } = r, out: Opportunity[] = [];
  const contractPct = Number(user.tenant.contractSavingPct), bundlePct = Number(user.tenant.bundleSavingPct), { money, price } = format;
  const name = (id: string) => s.supplier.get(id)?.name ?? "?", href = (extra: SpendFilter) => `/spend/lines${filterQuery(f, { year: String(year), ...extra })}`;
  const pieces = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 0 });

  if (s.hasContracts) for (const [id, v] of sumBy(lines.filter((l) => !l.underContract), (l) => l.supplierId)) {
    if (v >= s.bands[0]) out.push({ key: `contract:${id}`, kind: "contract", title: `${name(id)} has no contract`, detail: `${money(v)} of spend`, how: `${contractPct}% of the spend`, value: (v * contractPct) / 100, href: href({ supplier: id, contract: "0" }), draft: { title: `Contract with ${name(id)}`, type: "REDUCTION", supplierId: id, currency: s.currency } });
  }

  const byItem = new Map<string, SpendLine[]>();
  for (const l of lines) if (l.itemNo && l.quantity && l.quantity > 0 && l.value > 0) { const k = l.itemNo.toLowerCase(); if (!byItem.has(k)) byItem.set(k, []); byItem.get(k)!.push(l); }
  for (const [k, ls] of byItem) {
    // An "item number" without a digit, such as "Drive", is a name for many things.
    if (isGeneral(ls) || !/\d/.test(k)) continue;
    const by = new Map<string, { value: number; qty: number }>();
    for (const l of ls) { const x = by.get(l.supplierId) ?? { value: 0, qty: 0 }; x.value += l.value; x.qty += l.quantity!; by.set(l.supplierId, x); }
    if (by.size < 2) continue;
    const prices = [...by].map(([id, x]) => ({ id, price: x.value / x.qty })).sort((a, b) => a.price - b.price), low = prices[0], high = prices[prices.length - 1];
    // Prices that are 4 times apart mean another unit or another thing under the same number.
    if (high.price > low.price * 4) continue;
    const qty = ls.reduce((a, l) => a + l.quantity!, 0), average = total(ls) / qty, itemNo = ls[0].itemNo!, text = ls.findLast((l) => l.description)?.description;
    out.push({ key: `prices:${k}`, kind: "prices", title: `${itemNo} has ${prices.length} different prices`, detail: [text, `${price(low.price, s.currency)} to ${price(high.price, s.currency)}`].filter(Boolean).join(", "), how: `${pieces(qty)} pieces, all at the lowest price of ${price(low.price, s.currency)} (${name(low.id)})`, value: (average - low.price) * qty, href: `/spend/items${filterQuery({ item: itemNo, in: f.in })}`, draft: { title: `Best price for ${text ?? itemNo}`, type: "REDUCTION", itemNo, currency: s.currency, oldPrice: average, newPrice: low.price, qty } });
  }

  const bought = new Set(lines.filter((l) => l.itemNo).map((l) => l.itemNo!.toLowerCase()));
  for (const i of itemStats(kept.filter((l) => l.itemNo && l.date.getUTCFullYear() <= year && bought.has(l.itemNo.toLowerCase())))) {
    const c = i.change;
    if (!c || !isDearer(i) || c.last.date.getUTCFullYear() !== year || !c.last.amount) continue;
    const qty = c.prices.filter((l) => l.date.getUTCFullYear() === year).reduce((a, l) => a + l.quantity!, 0), more = c.last.unitPrice! - c.first.unitPrice!;
    out.push({ key: `rise:${i.itemNo.toLowerCase()}|${c.supplierId}|${c.currency}`, kind: "rise", title: `${i.itemNo} became ${c.percent.toFixed(1)}% more expensive`, detail: [i.description, `${name(c.supplierId)}, from ${price(c.first.unitPrice!, c.currency)} to ${price(c.last.unitPrice!, c.currency)}`].filter(Boolean).join(", "), how: `${price(more, c.currency)} more × ${pieces(qty)} pieces`, value: more * qty * (c.last.value / c.last.amount), href: `/spend/items${filterQuery({ item: i.itemNo, in: f.in })}`, draft: { title: `Old price back for ${i.description || i.itemNo}`, type: "REDUCTION", supplierId: c.supplierId, itemNo: i.itemNo, currency: c.currency, oldPrice: c.last.unitPrice!, newPrice: c.first.unitPrice!, qty } });
  }

  // Categories, or the category names from the files where purchases are not sorted yet.
  const groups = new Map<string, SpendLine[]>();
  for (const l of lines) {
    const k = l.categoryId ?? (l.categoryText && !/undefined|unknown|not (assigned|sorted)|^(n\/?a|other|others|misc.*|-+)$/i.test(l.categoryText.trim()) ? `text:${l.categoryText.trim().toLowerCase()}` : null);
    if (k) { if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(l); }
  }
  for (const [k, ls] of groups) {
    const n = new Set(ls.map((l) => l.supplierId)).size, v = total(ls), own = ls[0].categoryId;
    if (n < 5 || v < s.bands[0]) continue;
    const label = own ? s.category.get(own)?.name ?? "?" : ls[0].categoryText!;
    out.push({ key: `bundle:${k}`, kind: "bundle", title: `${label} has ${n} suppliers`, detail: `${money(v)} of spend`, how: `${bundlePct}% of the spend with fewer suppliers`, value: (v * bundlePct) / 100, href: own ? href({ category: own }) : "/spend/sort", draft: { title: `Fewer suppliers for ${label}`, type: "REDUCTION", categoryId: own ?? undefined, currency: s.currency } });
  }

  const timed = lines.filter((l) => l.termId && s.terms.has(l.termId) && l.value > 0), days = (l: SpendLine) => s.terms.get(l.termId!)!.days, base = total(timed);
  const average = base ? timed.reduce((a, l) => a + l.value * days(l), 0) / base : 0;
  const early = new Map<string, { value: number; days: number }>();
  for (const l of timed) { const x = early.get(l.supplierId) ?? { value: 0, days: 0 }; x.value += l.value; x.days += l.value * days(l); early.set(l.supplierId, x); }
  for (const [id, x] of early) {
    const d = x.days / x.value;
    if (average - d >= 5) out.push({ key: `terms:${id}`, kind: "terms", title: `${name(id)} is paid after ${Math.round(d)} days`, detail: `Your average is ${Math.round(average)} days`, how: "Cash that stays in your bank longer. It is not a lower price.", value: (x.value * (average - d)) / 365, href: href({ supplier: id }), draft: { title: `Later payment with ${name(id)}`, type: "CASH", supplierId: id, currency: s.currency } });
  }
  return { r, list: out.filter((o) => o.value >= s.bands[0] / 20).sort((a, b) => b.value - a.value) };
}

// Opportunities that already have a savings project, with its owner.
export async function startedProjects(tenantId: string, companyIds: string[]) {
  const rows = await db.saving.findMany({ where: { tenantId, companyId: { in: companyIds }, sourceKey: { not: null }, step: { not: "DROPPED" } }, select: { id: true, sourceKey: true, ownerId: true, owner: { select: { name: true } } } });
  return new Map(rows.map((x) => [x.sourceKey!, { id: x.id, ownerId: x.ownerId, owner: x.owner.name }]));
}
