import "server-only";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { loadConverter } from "@/lib/rates";
import { regionOf } from "@/lib/suppliers";
import { CURRENCIES } from "@/lib/reference-data";
import { aliasKey, readTerm, spendCurrencyOf, termKey, termName } from "@/lib/spend-parse";
import type { SpendRuleField } from "@/generated/prisma/client";

const on = (u: CurrentUser) => moduleOn(u.tenant, "spend");
// Company admins, buyers and finance see all spend. Only admins and buyers upload and sort.
export const canManageSpend = (u: CurrentUser) => on(u) && hasPermission(u, "supplier.manage");
export const canViewSpend = (u: CurrentUser) => canManageSpend(u) || (on(u) && hasPermission(u, "finance.export"));

export const spendCompanyIds = (u: CurrentUser) =>
  [...new Set(u.memberships.filter((m) => hasPermission(u, "supplier.manage", m.companyId) || hasPermission(u, "finance.export", m.companyId)).map((m) => m.companyId))];

export type SpendLine = {
  id: string; source: "po" | "file"; poId: string | null; poNo: string | null; invoiceNo: string | null; date: Date; companyId: string;
  value: number; amount: number; currency: string; // value is in the main currency
  supplierId: string; categoryId: string | null; ownCategoryId: string | null;
  description: string | null; itemNo: string | null; materialGroup: string | null; categoryText: string | null; quantity: number | null; unitPrice: number | null;
  gl: string | null; costCentre: string | null; department: string | null; termId: string | null; buyerId: string | null; underContract: boolean;
};

type FileRow = {
  id: string; companyId: string; supplierId: string; t: number; amount: number; currencyCode: string; quantity: number | null; description: string | null; categoryId: string | null; categoryText: string | null;
  itemNo: string | null; materialGroup: string | null; glCode: string | null; costCentre: string | null; department: string | null; invoiceNo: string | null; poNo: string | null; paymentTerm: string | null; buyer: string | null;
};

export const KIND_LABEL = { DIRECT: "Direct", INDIRECT: "Indirect" } as const;
const DAY = 86_400_000;
const NO_COVER = /\bnda\b|non.?disclosure|confidential|employment/i; // these contracts do not cover purchases

// Every purchase of the customer: lines of sent POs and rows of saved files, in one list with one currency.
export async function loadSpend(user: CurrentUser, shownIn?: string, companyIds = spendCompanyIds(user)) {
  const t = user.tenantId;
  const scope = { tenantId: t, companyId: { in: companyIds } };
  const [companies, poLines, rows, rules, categories, suppliers, contracts, terms, users] = await Promise.all([
    db.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true, currencyCode: true }, orderBy: { createdAt: "asc" } }),
    // A sent PO that is being revised still counts; cancelled ones do not.
    moduleOn(user.tenant, "purchase_orders") ? db.purchaseOrderLine.findMany({
      where: { po: { ...scope, sentAt: { not: null }, status: { not: "CANCELLED" } } },
      select: {
        id: true, lineTotal: true, quantity: true, unitPrice: true, description: true, itemNo: true, categoryId: true, glAccount: { select: { code: true } }, costCentre: { select: { code: true } },
        po: { select: { id: true, number: true, orderDate: true, companyId: true, currencyCode: true, supplierId: true, paymentTermId: true, buyerId: true, department: { select: { name: true } } } },
      },
    }) : [],
    // Read directly, because there can be hundreds of thousands of rows.
    db.$queryRaw<FileRow[]>`
      SELECT "id", "companyId", "supplierId", (extract(epoch FROM "date") * 1000)::float8 AS "t", "amount"::float8 AS "amount", "currencyCode", "quantity"::float8 AS "quantity", "description", "categoryId", "categoryText",
        "itemNo", "materialGroup", "glCode", "costCentre", "department", "invoiceNo", "poNo", "paymentTerm", "buyer"
      FROM "SpendRow" WHERE "tenantId" = ${t} AND "companyId" = ANY(${companyIds})`,
    db.spendRule.findMany({ where: { tenantId: t } }),
    db.category.findMany({ where: { tenantId: t }, orderBy: { code: "asc" } }),
    db.supplier.findMany({ where: { tenantId: t }, select: { id: true, name: true, number: true, status: true, countryCode: true, categoryId: true, paymentTermId: true, createdAt: true } }),
    moduleOn(user.tenant, "contracts") ? db.contract.findMany({
      where: { ...scope, status: { in: ["ACTIVE", "ENDED", "TERMINATED"] } },
      select: { id: true, number: true, name: true, supplierId: true, status: true, startDate: true, signedAt: true, endDate: true, evergreen: true, autoRenew: true, terminatedAt: true, renewalDecision: true, type: { select: { name: true } } },
    }) : [],
    db.paymentTerm.findMany({ where: { tenantId: t }, select: { id: true, name: true, days: true, isActive: true } }),
    db.user.findMany({ where: { tenantId: t }, select: { id: true, name: true } }),
  ]);
  const own = spendCurrencyOf(user.tenant.spendCurrency, companies[0]?.currencyCode ?? "EUR");
  const currency = CURRENCIES.find((c) => c.code === shownIn)?.code ?? own;
  // The switch at the top: the usual currency, euro, dollar, the company's own and the one used most in the purchases.
  const often = new Map<string, number>();
  for (const c of [...poLines.map((l) => l.po.currencyCode), ...rows.map((r) => r.currencyCode)]) often.set(c, (often.get(c) ?? 0) + 1);
  const switches = [...new Set([own, "EUR", "USD", ...[...often].sort((a, b) => b[1] - a[1]).slice(0, 1).map(([c]) => c), companies[0]?.currencyCode ?? "EUR", currency])].slice(0, 6);
  const convert = await loadConverter([currency, ...poLines.map((l) => l.po.currencyCode), ...rows.map((r) => r.currencyCode)]);
  const supplier = new Map(suppliers.map((s) => [s.id, s]));
  const rule = new Map(rules.map((r) => [`${r.field}|${r.value.toLowerCase()}`, r.categoryId]));

  const covering = contracts.filter((c) => !NO_COVER.test(c.type?.name ?? ""));
  const periods = new Map<string, { from: number; to: number }[]>();
  for (const c of covering) {
    const from = (c.startDate ?? c.signedAt)?.getTime() ?? (c.status === "ACTIVE" ? 0 : Infinity);
    const to = c.terminatedAt?.getTime() ?? (c.evergreen || (c.autoRenew && c.status === "ACTIVE") || !c.endDate ? Infinity : c.endDate.getTime());
    periods.set(c.supplierId, [...(periods.get(c.supplierId) ?? []), { from, to }]);
  }

  // 1. the category on the purchase, 2. remembered rules, 3. the supplier's category, 4. not sorted
  const sort = (l: { ownCategoryId: string | null; categoryText: string | null; itemNo: string | null; materialGroup: string | null; supplierId: string; gl: string | null; costCentre: string | null }) => {
    if (l.ownCategoryId) return l.ownCategoryId;
    const by = (f: SpendRuleField, v: string | null) => (v ? rule.get(`${f}|${v.toLowerCase()}`) : undefined);
    return by("ITEM", l.itemNo) ?? by("CATEGORY_TEXT", l.categoryText) ?? by("MATERIAL_GROUP", l.materialGroup) ?? by("SUPPLIER", l.supplierId) ?? by("GL", l.gl) ?? by("COST_CENTRE", l.costCentre)
      ?? supplier.get(l.supplierId)?.categoryId ?? null;
  };
  // Payment terms in files are free texts. The same terms from the app's own list are used where they exist, others are named by their days.
  const termOf = new Map<string, { id: string; name: string; days: number }>(terms.map((x) => [x.id, x]));
  const ownTerms = new Map(terms.toSorted((a, b) => Number(a.isActive) - Number(b.isActive)).map((x) => [termKey({ days: x.days, endOfMonth: !!readTerm(x.name)?.endOfMonth }), x.id]));
  const termIds = new Map<string, string | null>();
  const fileTerm = (text: string) => {
    if (!termIds.has(text)) {
      const term = readTerm(text), id = term && (ownTerms.get(termKey(term)) ?? `file:${termKey(term)}`);
      if (term && !termOf.has(id!)) termOf.set(id!, { id: id!, name: termName(term), days: term.days });
      termIds.set(text, id);
    }
    return termIds.get(text)!;
  };
  // Buyers in files are names or initials. A name that is also a user of the app is that user.
  const buyers = new Map(users.map((u) => [u.id, u.name])), buyerIds = new Map(users.map((u) => [aliasKey(u.name), u.id]));
  const fileBuyer = (text: string) => {
    const key = aliasKey(text);
    if (!buyerIds.has(key)) { buyerIds.set(key, `file:${key}`); buyers.set(`file:${key}`, text); }
    return buyerIds.get(key)!;
  };
  const noRate = new Map<string, number>();
  const lines: SpendLine[] = [];
  const add = (l: Omit<SpendLine, "value" | "categoryId" | "underContract">) => {
    const value = convert(l.amount, l.currency, currency, l.date);
    if (value === null) return void noRate.set(l.currency, (noRate.get(l.currency) ?? 0) + 1);
    const d = l.date.getTime();
    lines.push({ ...l, value, categoryId: sort(l), underContract: !!periods.get(l.supplierId)?.some((p) => p.from <= d && d <= p.to) });
  };
  for (const l of poLines) {
    add({
      id: l.id, source: "po", poId: l.po.id, poNo: l.po.number, invoiceNo: null, date: l.po.orderDate, companyId: l.po.companyId, amount: Number(l.lineTotal), currency: l.po.currencyCode,
      supplierId: l.po.supplierId, ownCategoryId: l.categoryId, description: l.description, itemNo: l.itemNo, materialGroup: null, categoryText: null, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice),
      gl: l.glAccount?.code ?? null, costCentre: l.costCentre?.code ?? null, department: l.po.department?.name ?? null, termId: l.po.paymentTermId ?? supplier.get(l.po.supplierId)?.paymentTermId ?? null, buyerId: l.po.buyerId,
    });
  }
  for (const r of rows) {
    const { quantity } = r;
    add({
      id: r.id, source: "file", poId: null, poNo: r.poNo, invoiceNo: r.invoiceNo, date: new Date(r.t), companyId: r.companyId, amount: r.amount, currency: r.currencyCode,
      supplierId: r.supplierId, ownCategoryId: r.categoryId, description: r.description, itemNo: r.itemNo, materialGroup: r.materialGroup, categoryText: r.categoryText, quantity, unitPrice: quantity ? r.amount / quantity : null,
      gl: r.glCode, costCentre: r.costCentre, department: r.department, termId: (r.paymentTerm && fileTerm(r.paymentTerm)) || (supplier.get(r.supplierId)?.paymentTermId ?? null), buyerId: r.buyer && fileBuyer(r.buyer),
    });
  }
  return {
    lines, currency, ownCurrency: own, switches, companies, categories, category: new Map(categories.map((c) => [c.id, c])), suppliers, supplier, contracts: covering, rules, noRate,
    terms: termOf, buyers, lowCost: new Set(user.tenant.lowCostCountries), bands: cleanBands(user.tenant.spendBands), hasContracts: moduleOn(user.tenant, "contracts"),
  };
}
export type Spend = Awaited<ReturnType<typeof loadSpend>>;

export const cleanBands = (b: number[]) => { const x = [...new Set(b.filter((n) => n > 0))].sort((p, q) => p - q); return x.length ? x : [1000, 10000, 50000]; };

// ---- Filters, shared by all spend pages through the address bar ----
export type SpendFilter = Record<string, string | undefined>;
export const FILTER_KEYS = ["year", "month", "kind", "category", "supplier", "cc", "gl", "buyer", "company", "term", "region", "country", "lowcost", "ccy", "contract", "band", "item", "q", "in"] as const;
export const filterQuery = (f: SpendFilter, extra: SpendFilter = {}) => {
  const out = new URLSearchParams();
  for (const k of FILTER_KEYS) { const v = k in extra ? extra[k] : f[k]; if (v) out.set(k, v); }
  const s = out.toString();
  return s ? `?${s}` : "";
};

export const bandOf = (bands: number[], total: number) => bands.filter((b) => total >= b).length;
export const supplierTotals = (lines: SpendLine[]) => sumBy(lines, (l) => l.supplierId);
export function sumBy<K>(lines: SpendLine[], key: (l: SpendLine) => K) {
  const m = new Map<K, number>();
  for (const l of lines) { const k = key(l); m.set(k, (m.get(k) ?? 0) + l.value); }
  return m;
}
// How many of the largest suppliers together make 80% of the spend. The values are sorted, largest first.
export function countFor80(values: number[]) {
  const sum = values.reduce((a, b) => a + Math.max(0, b), 0);
  let run = 0;
  for (let i = 0; i < values.length; i++) if ((run += Math.max(0, values[i])) >= sum * 0.8) return i + 1;
  return values.length;
}
export const total = (lines: SpendLine[]) => lines.reduce((s, l) => s + l.value, 0);

const matches = (s: Spend, f: SpendFilter) => {
  const termIds = f.term ? new Set(f.term.split(",")) : null;
  const suppliers = f.supplier ? new Set(f.supplier.split(",")) : null;
  const q = f.q?.trim().toLowerCase();
  return (l: SpendLine) => {
    const cat = l.categoryId ? s.category.get(l.categoryId) : null;
    const country = s.supplier.get(l.supplierId)?.countryCode ?? null;
    return (!f.kind || (f.kind === "none" ? !!cat && !cat.kind : cat?.kind === f.kind))
      && (!f.category || (f.category === "none" ? !cat : l.categoryId === f.category))
      && (!suppliers || suppliers.has(l.supplierId))
      && (!f.cc || (f.cc === "none" ? !l.costCentre : l.costCentre === f.cc))
      && (!f.gl || (f.gl === "none" ? !l.gl : l.gl === f.gl))
      && (!f.buyer || (f.buyer === "none" ? !l.buyerId : l.buyerId === f.buyer))
      && (!f.company || l.companyId === f.company)
      && (!termIds || termIds.has(l.termId ?? "none"))
      && (!f.region || (f.region === "Unknown" ? !country : !!country && regionOf(country) === f.region))
      && (!f.lowcost || (f.lowcost === "1" ? !!country && s.lowCost.has(country) : !!country && !s.lowCost.has(country)))
      && (!f.country || country === f.country)
      && (!f.ccy || l.currency === f.ccy)
      && (!f.contract || l.underContract === (f.contract === "1"))
      && (!f.item || l.itemNo?.toLowerCase() === f.item.toLowerCase())
      && (!q || [l.description, l.itemNo, l.poNo, l.invoiceNo, s.supplier.get(l.supplierId)?.name].some((v) => v?.toLowerCase().includes(q)));
  };
};

// The chosen year and the same period one year earlier. A running year is compared with the same months and days only.
export function applyFilter(s: Spend, f: SpendFilter, now = new Date()) {
  const years = [...new Set(s.lines.map((l) => l.date.getUTCFullYear()))].sort((a, b) => b - a);
  const thisYear = now.getUTCFullYear();
  const wanted = Number(f.year);
  const all = f.year === "all";
  const year = years.includes(wanted) ? wanted : years.includes(thisYear) ? thisYear : years[0] ?? thisYear;
  const ok = matches(s, f);
  const kept = s.lines.filter(ok);
  const month = Number(f.month) || 0;
  const inMonth = (l: SpendLine) => !month || l.date.getUTCMonth() + 1 === month;
  let lines = kept.filter((l) => (all || l.date.getUTCFullYear() === year) && inMonth(l));
  const running = !all && year === thisYear;
  const cut = Date.UTC(year - 1, now.getUTCMonth(), now.getUTCDate());
  const before = all ? [] : kept.filter((l) => l.date.getUTCFullYear() === year - 1 && inMonth(l) && (!running || l.date.getTime() <= cut));
  if (f.band) {
    const t = supplierTotals(lines), n = Number(f.band);
    lines = lines.filter((l) => bandOf(s.bands, t.get(l.supplierId)!) === n);
  }
  // Uploaded files are often from earlier years, and the current year is shown first.
  const other = f.year || !lines.length ? [] : [...sumBy(kept, (l) => l.date.getUTCFullYear())].filter(([y]) => y !== year), most = other.length && other.reduce((x, [, v]) => x + v, 0) > total(lines);
  const elsewhere = most ? other.map(([y]) => y).sort((a, b) => a - b) : [];
  return { lines, before, kept, elsewhere, years, year, all, running, label: all ? "all years" : String(year), beforeLabel: running ? `the same period in ${year - 1}` : String(year - 1) };
}

// An item number such as "Spare parts" is used for many different things.
export const isGeneral = (ls: SpendLine[]) => new Set(ls.map((l) => l.description?.trim().toLowerCase() ?? "")).size > Math.max(2, ls.length * 0.3);

// ---- Items: price history and number of suppliers ----
export function itemStats(lines: SpendLine[], counts: (l: SpendLine) => boolean = () => true) {
  const by = new Map<string, SpendLine[]>();
  for (const l of lines) if (l.itemNo) { const k = l.itemNo.toLowerCase(); if (!by.has(k)) by.set(k, []); by.get(k)!.push(l); }
  return [...by.values()].map((ls) => {
    ls.sort((a, b) => a.date.getTime() - b.date.getTime());
    // Prices are compared only within one supplier and one currency, so exchange rates never look like a price change.
    const series = new Map<string, SpendLine[]>();
    // A number such as "Spare parts" is used for many different things. Then only purchases with the same description are compared.
    const general = isGeneral(ls);
    for (const l of ls) if (l.unitPrice && l.unitPrice > 0 && (l.quantity ?? 0) > 0) { const k = `${l.supplierId}|${l.currency}${general ? `|${l.description?.trim().toLowerCase() ?? ""}` : ""}`; if (!series.has(k)) series.set(k, []); series.get(k)!.push(l); }
    let change: { supplierId: string; currency: string; first: SpendLine; last: SpendLine; percent: number; prices: SpendLine[]; effect: number } | null = null;
    for (const p of series.values()) {
      const first = p[0], last = p[p.length - 1];
      if (p.length < 2 || first.date.getTime() === last.date.getTime()) continue;
      // Prices that are 4 times apart mean another unit, a placeholder price or a general item number, not a price change.
      const ratio = last.unitPrice! / first.unitPrice!;
      const all = p.map((l) => l.unitPrice!);
      if (ratio > 4 || ratio < 0.25 || Math.max(...all) > 4 * Math.min(...all)) continue;
      const percent = (ratio - 1) * 100;
      if (!change || Math.abs(percent) > Math.abs(change.percent)) change = { supplierId: first.supplierId, currency: first.currency, first, last, percent, prices: p, effect: 0 };
    }
    // What the purchases cost more (or less) than at the first price.
    if (change) for (const l of change.prices) { const x = l.unitPrice! / change.first.unitPrice!; if (x <= 4 && x >= 0.25 && counts(l)) change.effect += l.value * (1 - 1 / x); }
    return { itemNo: ls[ls.length - 1].itemNo!, description: ls.findLast((l) => l.description)?.description ?? "", suppliers: new Set(ls.map((l) => l.supplierId)).size, purchases: ls.length, value: total(ls), change, latest: ls.findLast((l) => l.unitPrice && l.unitPrice > 0 && (l.quantity ?? 0) > 0) ?? null, lines: ls };
  });
}
export type ItemStat = ReturnType<typeof itemStats>[number];
export const priceEffect = (i: ItemStat) => Math.abs(i.change?.effect ?? 0);
export const isDearer = (i: ItemStat) => !!i.change && i.change.percent >= 0.5;
export const isCheaper = (i: ItemStat) => !!i.change && i.change.percent <= -0.5;
export const effectSum = (items: ItemStat[], sign: 1 | -1) => items.reduce((x, i) => x + Math.max(0, sign * (i.change?.effect ?? 0)), 0);

// ---- Detailed analysis ----
export async function analyse(user: CurrentUser, s: Spend, r: ReturnType<typeof applyFilter>, f: SpendFilter, now = new Date()) {
  const { lines, before, kept } = r;
  const sum = total(lines);
  const totals = supplierTotals(lines);
  const bands = Array.from({ length: s.bands.length + 1 }, (_, i) => ({ i, from: s.bands[i - 1] ?? null, to: s.bands[i] ?? null, suppliers: 0, value: 0 }));
  for (const v of totals.values()) { const b = bands[bandOf(s.bands, v)]; b.suppliers++; b.value += v; }

  const byTerm = [...sumBy(lines, (l) => l.termId)].map(([id, value]) => ({ id, name: id ? s.terms.get(id)?.name ?? "?" : "Not known", days: id ? s.terms.get(id)?.days ?? 0 : null, value })).sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999));
  const withDays = byTerm.filter((t) => t.days !== null && t.value > 0), dayBase = withDays.reduce((x, t) => x + t.value, 0);
  const averageDays = dayBase ? withDays.reduce((x, t) => x + t.value * t.days!, 0) / dayBase : null;
  // The supplier where moving to the average payment time keeps the most cash in the bank.
  let cash = null as { supplierId: string; days: number; value: number } | null;
  if (averageDays !== null) {
    const shorter = new Map<string, { cash: number; days: number; value: number }>();
    for (const l of lines) {
      const days = l.termId ? s.terms.get(l.termId)?.days : undefined;
      if (days === undefined || days >= averageDays || l.value <= 0) continue;
      const x = shorter.get(l.supplierId) ?? { cash: 0, days: 0, value: 0 };
      x.cash += (l.value * (averageDays - days)) / 365; x.days += days * l.value; x.value += l.value;
      shorter.set(l.supplierId, x);
    }
    const period = r.running ? Math.max(30, (now.getTime() - Date.UTC(r.year, 0, 1)) / DAY) : 365;
    for (const [supplierId, x] of shorter) { const v = (x.cash * 365) / period; if (!cash || v > cash.value) cash = { supplierId, days: Math.round(x.days / x.value), value: v }; }
    if (cash && (cash.value < s.bands[0] / 10 || r.all)) cash = null;
  }

  const country = (l: SpendLine) => s.supplier.get(l.supplierId)?.countryCode ?? null;
  const regionSum = (ls: SpendLine[]) => [...sumBy(ls, (l) => regionOf(country(l)))].map(([region, value]) => ({ region, value })).sort((a, b) => b.value - a.value);
  const low = lines.filter((l) => s.lowCost.has(country(l) ?? "")), high = lines.filter((l) => country(l) && !s.lowCost.has(country(l)!));
  const regions = { low: { value: total(low), rows: regionSum(low) }, high: { value: total(high), rows: regionSum(high) }, unknown: total(lines.filter((l) => !country(l))) };
  const currencies = [...sumBy(lines, (l) => l.currency)].map(([code, value]) => ({ code, value })).sort((a, b) => b.value - a.value);

  // Price changes look at all purchases up to the end of the chosen year, for items bought in that year.
  const inYear = new Set(lines.filter((l) => l.itemNo).map((l) => l.itemNo!.toLowerCase()));
  const history = kept.filter((l) => l.itemNo && inYear.has(l.itemNo.toLowerCase()) && (r.all || l.date.getUTCFullYear() <= r.year));
  const items = itemStats(history, (l) => r.all || l.date.getUTCFullYear() === r.year);
  const cheaper = items.filter(isCheaper).sort((a, b) => priceEffect(b) - priceEffect(a));
  const dearer = items.filter(isDearer).sort((a, b) => priceEffect(b) - priceEffect(a));
  const single = itemStats(lines).filter((i) => i.suppliers === 1 && i.purchases > 1);

  // Suppliers with many small orders
  const orders = new Map<string, Map<string, number>>();
  for (const l of lines) {
    const id = l.poId ?? l.poNo ?? l.invoiceNo;
    if (!id) continue;
    if (!orders.has(l.supplierId)) orders.set(l.supplierId, new Map());
    const o = orders.get(l.supplierId)!;
    o.set(id, (o.get(id) ?? 0) + l.value);
  }
  const small = [...orders].map(([supplierId, o]) => { const value = [...o.values()].reduce((a, b) => a + b, 0); return { supplierId, count: o.size, value, average: value / o.size }; })
    .filter((x) => x.count >= 6 && x.average > 0 && x.average < s.bands[0]).sort((a, b) => b.count - a.count);

  // New this year, and active suppliers nobody bought from for 12 months. These look at all purchases, whatever the filter.
  const first = new Map<string, number>(), last = new Map<string, number>();
  let oldest = Infinity;
  for (const l of s.lines) { const d = l.date.getTime(); oldest = Math.min(oldest, d); first.set(l.supplierId, Math.min(first.get(l.supplierId) ?? Infinity, d)); last.set(l.supplierId, Math.max(last.get(l.supplierId) ?? 0, d)); }
  const start = Date.UTC(r.year, 0, 1), yearAgo = now.getTime() - 365 * DAY;
  const fresh = r.all || oldest >= start ? null : [...totals.keys()].filter((id) => first.get(id)! >= start);
  const unused = oldest > yearAgo ? null : s.suppliers.filter((x) => (x.status === "ACTIVE" || x.status === "DRAFT") && (last.get(x.id) ?? x.createdAt.getTime()) < yearAgo).map((x) => ({ ...x, last: last.has(x.id) ? new Date(last.get(x.id)!) : null }));

  const compare = <K extends string | null>(key: (l: SpendLine) => K) => {
    const a = sumBy(lines, key), b = sumBy(before, key);
    return [...new Set([...a.keys(), ...b.keys()])].map((k) => ({ key: k, value: a.get(k) ?? 0, before: b.get(k) ?? 0 })).sort((x, y) => y.value - x.value);
  };
  const buyerIds = [...new Set(s.lines.map((l) => l.buyerId).filter((x): x is string => !!x))];
  const scores = moduleOn(user.tenant, "evaluations") ? await db.supplierEvaluation.findMany({
    where: { tenantId: user.tenantId, status: "SUBMITTED", supplierId: { in: [...totals.keys()] } }, orderBy: [{ periodTo: "desc" }, { submittedAt: "desc" }], distinct: ["supplierId"], select: { supplierId: true, total: true, amberFrom: true },
  }) : [];

  // Risks
  const ranked = [...totals].sort((a, b) => b[1] - a[1]);
  const risks: { title: string; detail: string; meaning: string; value: number; href: string }[] = [];
  const name = (id: string) => s.supplier.get(id)?.name ?? "?";
  const pct = (v: number) => `${Math.round((v / sum) * 100)}%`;
  const lineHref = (ids: string[]) => ({ supplier: ids.slice(0, 60).join(",") });
  const href = (extra: SpendFilter) => `/spend/lines${filterQuery(f, { year: r.all ? "all" : String(r.year), ...extra })}`;
  if (sum > 0 && ranked.length > 3) {
    const one = ranked[0][1] / sum >= 0.3, two = ranked[0][1] + ranked[1][1];
    if (one) risks.push({ title: "High dependence on one supplier", detail: name(ranked[0][0]), meaning: `${pct(ranked[0][1])} of this spend goes to one supplier`, value: ranked[0][1], href: href(lineHref([ranked[0][0]])) });
    else if (two / sum >= 0.4) risks.push({ title: "High dependence on two suppliers", detail: `${name(ranked[0][0])} and ${name(ranked[1][0])}`, meaning: `${pct(two)} of this spend goes to them`, value: two, href: href(lineHref([ranked[0][0], ranked[1][0]])) });
  }
  const bare = lines.filter((l) => !l.underContract), bareValue = total(bare);
  if (s.hasContracts && sum > 0 && bareValue / sum >= 0.05) {
    const n = new Set(bare.map((l) => l.supplierId)).size;
    risks.push({ title: "Bought without a contract", detail: `${n} supplier${n === 1 ? "" : "s"}`, meaning: `${pct(bareValue)} of this spend has no agreed prices and terms`, value: bareValue, href: href({ contract: "0" }) });
  }
  const soon = s.contracts.filter((c) => c.status === "ACTIVE" && !c.evergreen && !c.autoRenew && c.endDate && c.renewalDecision !== "renew" && c.endDate.getTime() >= now.getTime() - DAY && c.endDate.getTime() <= now.getTime() + 90 * DAY && (totals.get(c.supplierId) ?? 0) > 0)
    .sort((a, b) => totals.get(b.supplierId)! - totals.get(a.supplierId)!);
  for (const c of soon.slice(0, 3)) {
    const left = Math.max(0, Math.ceil((c.endDate!.getTime() - now.getTime()) / DAY));
    risks.push({ title: "Contract ends soon", detail: `${name(c.supplierId)}, ${left === 0 ? "today" : `in ${left} day${left === 1 ? "" : "s"}`}`, meaning: "Renew or negotiate before it ends", value: totals.get(c.supplierId)!, href: href(lineHref([c.supplierId])) });
  }
  if (single.length) risks.push({ title: "Only one supplier", detail: `${single.length} item${single.length === 1 ? "" : "s"}`, meaning: "No second source if this supplier stops", value: single.reduce((x, i) => x + i.value, 0), href: `/spend/items${filterQuery(f, { year: r.all ? "all" : String(r.year) })}&show=single` });
  for (const e of scores.filter((x) => Number(x.total) < Number(x.amberFrom)).sort((a, b) => totals.get(b.supplierId)! - totals.get(a.supplierId)!).slice(0, 3)) {
    risks.push({ title: "Low supplier score", detail: `${name(e.supplierId)}, ${Number(e.total)} / 10`, meaning: "You buy from a supplier with a weak score", value: totals.get(e.supplierId)!, href: href(lineHref([e.supplierId])) });
  }
  risks.sort((a, b) => b.value - a.value);

  return { sum, supplierCount: totals.size, bands, byTerm, averageDays, cash, regions, currencies, dearer, cheaper, small, fresh, unused, totals, costCentres: compare((l) => l.costCentre), buyers: compare((l) => l.buyerId), buyerName: new Map(buyerIds.map((id) => [id, s.buyers.get(id) ?? "A former user"] as const).sort((x, y) => x[1].localeCompare(y[1]))), risks };
}
