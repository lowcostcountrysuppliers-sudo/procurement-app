import "server-only";
import { createGunzip, createGzip } from "node:zlib";
import { Readable } from "node:stream";
import { db } from "@/lib/db";
import { ALL_COUNTRIES } from "@/lib/suppliers";
import { loadConverter } from "@/lib/rates";
import type { Rows } from "@/lib/sheet-import";
import { FIELDS, aliasKey, amountOfKind, sameKind, supplierColumns, dayOrder, decimalSign, headingCurrency, isBlank, nameKey, nameMatcher, plain, readCurrency, readDate, readNumber, readTerm, spendCurrencyOf, termColumns, type Columns, type Field } from "@/lib/spend-parse";
import { formatDate } from "@/lib/dates";

export const MAX_ROWS = 100_000;
export const MAX_FILE_MB = 50;
export type LeaveOut = { column: number; value: string };
export type ImportOptions = { columns: Columns; currency?: string; leaveOut?: LeaveOut[]; remembered?: boolean; fields?: number }; // fields: how many fields the app knew when this was saved

// The cells of a sheet, compressed: one line per row, starting with its row number in the file.
export async function packRows({ rows, nums }: Rows): Promise<Uint8Array<ArrayBuffer>> {
  function* lines() { for (let i = 0; i < rows.length; i += 500) yield rows.slice(i, i + 500).map((r, j) => `${JSON.stringify([nums[i + j], ...r])}\n`).join(""); }
  const out: Buffer[] = [];
  for await (const c of Readable.from(lines()).pipe(createGzip({ level: 4 }))) out.push(c as Buffer);
  return new Uint8Array(Buffer.concat(out));
}
export async function unpackRows(data: Uint8Array | null): Promise<Rows> {
  const rows: string[][] = [], nums: number[] = [], same = new Map<string, string>();
  if (!data) return { rows, nums };
  const dec = new TextDecoder();
  let rest = "";
  for await (const chunk of Readable.from([Buffer.from(data)]).pipe(createGunzip())) {
    const parts = (rest + dec.decode(chunk as Buffer, { stream: true })).split("\n");
    rest = parts.pop()!;
    for (const p of parts) {
      const [n, ...cells] = JSON.parse(p) as [number, ...string[]];
      nums.push(n);
      rows.push(cells.map((c) => { const k = same.get(c); if (k !== undefined) return k; if (same.size < 500_000) same.set(c, c); return c; }));
    }
  }
  return { rows, nums };
}

// The choices the app proposes for a sheet.
export function guessOptions(head: string[], columns: Columns, known: Set<string>, body: string[][]): ImportOptions {
  const c = { ...columns };
  // With both "Supplier" and "Vendor", the one with more different names holds the real companies; the other one is often the group.
  const names = supplierColumns(head).map((i) => ({ i, n: new Set(body.map((r) => aliasKey(r[i] ?? "")).filter((v) => !isBlank(v))).size })).sort((a, b) => b.n - a.n);
  if (names.length > 1 && c.supplier !== undefined) c.supplier = names[0].i;
  // The payment terms come from the column with the most texts the app understands.
  const terms = new Map<string, number>(), good = (v = "") => { if (!terms.has(v)) terms.set(v, readTerm(v) ? 1 : 0); return terms.get(v)!; };
  const term = termColumns(head).map((i) => ({ i, n: body.reduce((n, r) => n + good(r[i]), 0) })).sort((a, b) => b.n - a.n)[0];
  if (term?.n) c.paymentTerm = term.i;
  // "PO Spend (DKK)": the amounts are in DKK, whatever a column such as "Original currency" says.
  const currency = c.amount === undefined ? null : headingCurrency(head[c.amount] ?? "", known);
  if (currency) delete c.currency;
  else if (c.amount !== undefined && c.currency !== undefined && !sameKind(head[c.amount], head[c.currency])) {
    const right = amountOfKind(head, head[c.currency]);
    if (right >= 0) c.amount = right; else delete c.currency; // the user says which currency it is
  }
  return { columns: c, ...(currency ? { currency } : {}) };
}

export type ReadyRow = {
  row: number; supplierKey: string; supplierId: string | null; date: Date; amount: number; currencyCode: string; quantity: number | null; categoryId: string | null;
  categoryText: string | null; description: string | null; itemNo: string | null; materialGroup: string | null; glCode: string | null; costCentre: string | null;
  department: string | null; invoiceNo: string | null; poNo: string | null; paymentTerm: string | null; buyer: string | null; name: string;
};
export type NewName = { key: string; name: string; rows: number; suggestion: { id: string; name: string } | null; country: string | null; number: string | null };

const ISO_CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
const COUNTRY = new Map<string, string>();
// Country names as other systems write them: English, German and Turkish, long and short.
const NAMES_OF = ["en", "de", "tr"].flatMap((l) => (["long", "short"] as const).map((style) => new Intl.DisplayNames([l], { type: "region", style })));
for (const c of ALL_COUNTRIES) for (const n of [c.code, c.name, ...NAMES_OF.map((x) => x.of(c.code) ?? c.code)]) { const k = plain(n).trim(); for (const v of [k, k.replace(/ & /g, " and "), k.replace(/^the /, "")]) if (!COUNTRY.has(v)) COUNTRY.set(v, c.code); }
for (const [k, v] of Object.entries({ uk: "GB", "great britain": "GB", england: "GB", usa: "US", "united states of america": "US", turkey: "TR", deutschland: "DE", grossbritannien: "GB", almanya: "DE", cin: "CN", ingiltere: "GB", abd: "US", italya: "IT", fransa: "FR", ispanya: "ES", polonya: "PL", hollanda: "NL", holland: "NL", "the netherlands": "NL", "czech republic": "CZ", "slovak republic": "SK", "hong kong": "HK", macau: "MO", "russian federation": "RU", korea: "KR", "republic of korea": "KR", "korea, republic of": "KR", "south korea": "KR", "viet nam": "VN", "peoples republic of china": "CN", "people's republic of china": "CN", prc: "CN", "taiwan, province of china": "TW", uae: "AE", "north macedonia": "MK", macedonia: "MK", "ivory coast": "CI" })) COUNTRY.set(k, v);
const readCountry = (v: string) => COUNTRY.get(plain(v).trim()) ?? null;

// Reads every row of an uploaded file with the chosen columns. Nothing is saved here.
export async function checkImport(imp: { id: string; tenantId: string; companyId: string; fileName: string; headerRow: number; data: Uint8Array | null; options: unknown }) {
  const { rows: sheet, nums } = await unpackRows(imp.data);
  const options = imp.options as ImportOptions;
  const col = options.columns ?? {};
  const head = sheet[imp.headerRow] ?? [];
  const body = sheet.slice(imp.headerRow + 1);
  const { tenant, ...own } = await db.company.findUniqueOrThrow({ where: { id: imp.companyId }, select: { countryCode: true, currencyCode: true, tenant: { select: { spendCurrency: true } } } });
  const company = { ...own, currencyCode: spendCurrencyOf(tenant.spendCurrency, own.currencyCode) };
  const missing = FIELDS.filter((f) => f.required && col[f.key] === undefined && !(f.key === "currency" && options.currency));
  const cell = (r: string[], f: Field) => { const v = col[f] === undefined ? "" : r[col[f]!]; return isBlank(v) ? "" : v.trim(); };
  const codes = new Set((await db.currency.findMany({ select: { code: true } })).map((c) => c.code));
  const leaveOut = (options.leaveOut ?? []).filter((x) => x.column < head.length);
  const isOut = (r: string[]) => leaveOut.find((x) => (r[x.column] ?? "").trim() === x.value);
  // A heading such as "Amount (DKK)" beside another chosen currency is almost always a mistake.
  const said = col.amount === undefined ? null : headingCurrency(head[col.amount] ?? "", codes);
  const currencyWarning = said && (col.currency !== undefined ? body.some((r) => { const v = readCurrency(cell(r, "currency")); return v && v !== said; }) : !!options.currency && options.currency !== said) ? said : null;
  const kindWarning = !said && col.amount !== undefined && col.currency !== undefined && !sameKind(head[col.amount] ?? "", head[col.currency] ?? "");
  // Orders to other companies of the same group are not spend with suppliers.
  let internal: (LeaveOut & { rows: number }) | null = null;
  for (const [i, h] of head.entries()) {
    if (internal || !/supplier|vendor|lieferant|kreditor|tedarikci|satici|intercompany|spend ?type/.test(plain(h))) continue;
    const n = new Map<string, number>();
    for (const r of body) { const v = (r[i] ?? "").trim(); if (/^(internal|intercompany|inter-company|intern|grup ici)$/i.test(plain(v))) n.set(v, (n.get(v) ?? 0) + 1); }
    for (const [value, rows] of n) if (!internal && rows < body.length && !leaveOut.some((x) => x.column === i && x.value === value)) internal = { column: i, value, rows };
  }
  const base = { head, sample: body.slice(0, 3), missing, company, total: body.length, allowCurrency: col.currency === undefined, leaveOut, internal, currencyWarning, kindWarning, body };
  if (missing.length) return { ...base, ready: [] as ReadyRow[], problems: [], skipped: [], names: [] as NewName[], sum: 0, fileSum: null, noRate: 0, extraOf: (): Record<string, string> | null => null, unknownCategories: [] as string[], unknownTerms: [] as string[] };

  const t = imp.tenantId;
  const [categories, suppliers, aliases, pos] = await Promise.all([
    db.category.findMany({ where: { tenantId: t }, select: { id: true, code: true, name: true } }),
    db.supplier.findMany({ where: { tenantId: t }, select: { id: true, name: true, tradingName: true, number: true, erpNumber: true } }),
    db.supplierAlias.findMany({ where: { tenantId: t }, select: { name: true, supplierId: true } }),
    // Sent orders are already counted by the app itself.
    db.purchaseOrder.findMany({ where: { tenantId: t, companyId: imp.companyId, sentAt: { not: null }, status: { not: "CANCELLED" } }, select: { number: true } }),
  ]);
  const known = codes;
  const catBy = new Map(categories.flatMap((c) => [[plain(c.name), c.id], [plain(c.code), c.id], [plain(`${c.code} ${c.name}`), c.id]] as [string, string][]));
  const byNumber = new Map(suppliers.flatMap((s) => [[s.number.toLowerCase(), s.id], ...(s.erpNumber ? [[s.erpNumber.toLowerCase(), s.id]] : [])] as [string, string][]));
  const byName = new Map([...aliases.map((a) => [a.name, a.supplierId]), ...suppliers.flatMap((s) => [...(s.tradingName ? [[aliasKey(s.tradingName), s.id]] : []), [aliasKey(s.name), s.id]])] as [string, string][]);
  const poNumbers = new Set(pos.map((p) => p.number.toUpperCase()));
  const nameOf = new Map(suppliers.map((s) => [s.id, s.name]));

  const csv = /\.(csv|txt)$/i.test(imp.fileName);
  const decimal = decimalSign(body.map((r) => cell(r, "amount")), csv);
  const qtyDecimal = decimalSign(body.map((r) => cell(r, "quantity")), csv);
  const order = dayOrder(body.map((r) => cell(r, "date")), company.countryCode === "US" ? "mdy" : "dmy");
  const used = new Set(Object.values(col));
  const extras = head.map((h, i) => ({ h: h.trim() || `Column ${i + 1}`, i })).filter((x) => !used.has(x.i));
  const tomorrow = Date.now() + 86_400_000;

  // Columns the app does not use yet, kept for later. Made only while saving, to need less memory.
  const at = new Map(nums.map((n, i) => [n, i]));
  const extraOf = (row: number) => {
    const r = sheet[at.get(row)!], out: Record<string, string> = {};
    let any = false;
    for (const x of extras) if (!isBlank(r[x.i])) { out[x.h.slice(0, 100)] = r[x.i].trim().slice(0, 500); any = true; }
    return any ? out : null;
  };
  const match = nameMatcher(suppliers.map((s) => ({ id: s.id, names: [s.name, ...(s.tradingName ? [s.tradingName] : [])] })));
  const matched = new Map<string, string | null>();
  const best = (key: string) => { if (!matched.has(key)) matched.set(key, match(key)); return matched.get(key)!; };
  const similar = (key: string, id: string) => best(key) === id;

  const ready: ReadyRow[] = [], problems: { row: number; message: string }[] = [], skipped: { row: number; message: string }[] = [];
  const unknown = new Map<string, NewName>(), unknownCategories = new Set<string>(), unknownTerms = new Map<string, boolean>();
  body.forEach((r, i) => {
    const row = nums[imp.headerRow + 1 + i];
    const text = (f: Field, max = 100) => cell(r, f).slice(0, max) || null;
    const number = cell(r, "supplierNumber");
    let name = cell(r, "supplier");
    if (number && name.endsWith(`(${number})`)) name = name.slice(0, -number.length - 2).trim() || name; // "Example Ltd (103)"
    const bad = (message: string) => void problems.push({ row, message });
    const out = isOut(r);
    if (out) return void skipped.push({ row, message: `Left out: ${head[out.column]} is “${out.value || "empty"}”.` });
    if (!name && !cell(r, "date")) return bad("No supplier and no date. If this is a total or an empty row, you can ignore it.");
    if (!name) return bad("The supplier is missing.");
    if (!cell(r, "date")) return bad("The date is missing.");
    const date = readDate(cell(r, "date"), order);
    if (!date) return bad(`“${cell(r, "date").slice(0, 30)}” is not a date. Use for example 31/01/2026.`);
    if (date.getTime() > tomorrow) return bad(`The date ${formatDate(date)} is in the future.`);
    if (date.getUTCFullYear() < 2000) return bad(`The date ${formatDate(date)} is too old.`);
    const amount = readNumber(cell(r, "amount"), decimal);
    if (amount === null) return bad(cell(r, "amount") ? `The amount “${cell(r, "amount").slice(0, 30)}” is not a number.` : "The amount is missing.");
    if (Math.abs(amount) >= 1e12) return bad("The amount is too large.");
    const currencyCode = col.currency === undefined ? options.currency! : readCurrency(cell(r, "currency"));
    if (!known.has(currencyCode) && ISO_CURRENCIES.has(currencyCode)) return bad(`There are no exchange rates for ${currencyCode}. If the file also has a column with converted amounts, you can choose that one under Columns.`);
    if (!known.has(currencyCode)) return bad(currencyCode ? `The currency “${currencyCode.slice(0, 20)}” is not known. Use for example EUR.` : "The currency is missing.");
    const poNo = text("poNo", 60);
    if (poNo && poNumbers.has(poNo.toUpperCase())) return void skipped.push({ row, message: `${poNo} is already in this app.` });

    const key = aliasKey(name);
    let supplierId = byName.get(key) ?? null;
    // Two systems can use the same number for different suppliers, so the names must be similar too.
    const sameNumber = supplierId || !number ? null : byNumber.get(number.toLowerCase()) ?? null;
    if (sameNumber && similar(key, sameNumber)) supplierId = sameNumber;
    if (!supplierId) {
      const n = unknown.get(key) ?? { key, name: name.replace(/\s+/g, " ").slice(0, 200), rows: 0, suggestion: sameNumber ? { id: sameNumber, name: nameOf.get(sameNumber)! } : null, country: readCountry(cell(r, "country")), number: number || null };
      n.rows++; n.country ??= readCountry(cell(r, "country"));
      unknown.set(key, n);
    }
    const cat = text("category");
    const categoryId = cat ? catBy.get(plain(cat)) ?? null : null;
    if (cat && !categoryId) unknownCategories.add(cat);
    const paymentTerm = text("paymentTerm");
    if (paymentTerm && !unknownTerms.has(paymentTerm)) unknownTerms.set(paymentTerm, !readTerm(paymentTerm));
    const qty = readNumber(cell(r, "quantity"), qtyDecimal);
    ready.push({
      row, supplierKey: key, supplierId, date, amount: Math.round(amount * 100) / 100, currencyCode, quantity: qty !== null && Math.abs(qty) < 1e12 ? qty : null, categoryId, categoryText: categoryId ? null : cat,
      description: text("description", 500), itemNo: text("itemNo", 60), materialGroup: text("materialGroup", 60), glCode: text("glCode", 40), costCentre: text("costCentre", 40),
      department: text("department"), invoiceNo: text("invoiceNo", 60), poNo, paymentTerm, buyer: text("buyer"), name,
    });
  });

  // The same purchase in an earlier upload is not counted twice, for example when every monthly file starts in January.
  const days = ready.filter((r) => r.supplierId && (r.invoiceNo || r.poNo)).map((r) => r.date.getTime());
  if (days.length) {
    const sameLine = (supplierId: string, invoiceNo: string | null, poNo: string | null, day: string, amount: number, itemNo: string | null, description: string | null) =>
      [supplierId, invoiceNo ?? "", poNo ?? "", day, amount.toFixed(2), itemNo ?? "", description ?? ""].join("|");
    const [from, to] = days.reduce(([a, b], d) => [Math.min(a, d), Math.max(b, d)], [Infinity, -Infinity]).map((d) => new Date(d));
    const earlier = new Map<string, number>();
    for (const r of await db.$queryRaw<{ s: string; i: string | null; p: string | null; d: string; a: number; n: string | null; x: string | null }[]>`
      SELECT "supplierId" AS s, "invoiceNo" AS i, "poNo" AS p, "date"::text AS d, "amount"::float8 AS a, "itemNo" AS n, "description" AS x FROM "SpendRow"
      WHERE "tenantId" = ${t} AND "companyId" = ${imp.companyId} AND "date" BETWEEN ${from} AND ${to} AND ("invoiceNo" IS NOT NULL OR "poNo" IS NOT NULL)`) {
      const k = sameLine(r.s, r.i, r.p, r.d, r.a, r.n, r.x);
      earlier.set(k, (earlier.get(k) ?? 0) + 1);
    }
    if (earlier.size) {
      const keep = ready.filter((r) => {
        const k = r.supplierId && (r.invoiceNo || r.poNo) ? sameLine(r.supplierId, r.invoiceNo, r.poNo, r.date.toISOString().slice(0, 10), r.amount, r.itemNo, r.description) : "", left = earlier.get(k) ?? 0;
        if (!left) return true;
        earlier.set(k, left - 1);
        skipped.push({ row: r.row, message: `${r.invoiceNo ? `Invoice ${r.invoiceNo}` : `This line of ${r.poNo}`} was already uploaded.` });
        return false;
      });
      ready.length = 0;
      for (const r of keep) ready.push(r);
    }
  }

  const names = [...unknown.values()].map((n) => { const id = best(n.key); return { ...n, suggestion: id ? { id, name: nameOf.get(id)! } : n.suggestion }; })
    .sort((a, b) => Number(!!b.suggestion) - Number(!!a.suggestion) || b.rows - a.rows);
  const convert = await loadConverter([company.currencyCode, ...ready.map((r) => r.currencyCode)]);
  let sum = 0, noRate = 0;
  for (const r of ready) { const v = convert(r.amount, r.currencyCode, company.currencyCode, r.date); if (v === null) noRate++; else sum += v; }
  const only = new Set(ready.map((r) => r.currencyCode));
  const fileSum = only.size === 1 && !only.has(company.currencyCode) ? { currency: [...only][0], sum: ready.reduce((a, r) => a + r.amount, 0) } : null;
  return { ...base, ready, extraOf, fileSum, problems, skipped, names, sum, noRate, unknownCategories: [...unknownCategories], unknownTerms: [...unknownTerms].filter(([, bad]) => bad).map(([v]) => v) };
}

// New names in the file that mean the same company ("ACME Ltd", "ACME LTD.") become one supplier.
export const sameCompany = (name: string) => nameKey(name) || aliasKey(name);
