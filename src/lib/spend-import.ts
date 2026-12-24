import "server-only";
import { db } from "@/lib/db";
import { ALL_COUNTRIES } from "@/lib/suppliers";
import { loadConverter } from "@/lib/rates";
import { FIELDS, aliasKey, dayOrder, decimalSign, nameKey, nameMatcher, plain, readCurrency, readDate, readNumber, type Columns, type Field } from "@/lib/spend-parse";

export const MAX_ROWS = 20_000;
export const MAX_FILE_MB = 10;
export type ImportOptions = { columns: Columns; currency?: string };

export type ReadyRow = {
  row: number; supplierKey: string; supplierId: string | null; date: Date; amount: number; currencyCode: string; quantity: number | null; categoryId: string | null;
  categoryText: string | null; description: string | null; itemNo: string | null; materialGroup: string | null; glCode: string | null; costCentre: string | null;
  department: string | null; invoiceNo: string | null; poNo: string | null; extra: Record<string, string> | null;
};
export type NewName = { key: string; name: string; rows: number; suggestion: { id: string; name: string } | null; country: string | null; number: string | null };

const COUNTRY = new Map<string, string>();
for (const c of ALL_COUNTRIES) { COUNTRY.set(c.code.toLowerCase(), c.code); COUNTRY.set(plain(c.name), c.code); }
for (const [k, v] of Object.entries({ uk: "GB", "great britain": "GB", england: "GB", usa: "US", "united states of america": "US", turkey: "TR", deutschland: "DE", grossbritannien: "GB", almanya: "DE", cin: "CN", ingiltere: "GB", abd: "US", italya: "IT", fransa: "FR", ispanya: "ES", polonya: "PL", hollanda: "NL" })) COUNTRY.set(k, v);
const readCountry = (v: string) => COUNTRY.get(plain(v).trim()) ?? null;

// Reads every row of an uploaded file with the chosen columns. Nothing is saved here.
export async function checkImport(imp: { id: string; tenantId: string; companyId: string; fileName: string; headerRow: number; sheet: unknown; options: unknown }) {
  const sheet = (imp.sheet ?? []) as string[][];
  const options = imp.options as ImportOptions;
  const col = options.columns ?? {};
  const head = sheet[imp.headerRow] ?? [];
  const body = sheet.slice(imp.headerRow + 1);
  const company = await db.company.findUniqueOrThrow({ where: { id: imp.companyId }, select: { countryCode: true, currencyCode: true } });
  const missing = FIELDS.filter((f) => f.required && col[f.key] === undefined && !(f.key === "currency" && options.currency));
  const cell = (r: string[], f: Field) => (col[f] === undefined ? "" : (r[col[f]!] ?? "").trim());
  const base = { head, sample: body.slice(0, 3), missing, company, total: body.length, allowCurrency: col.currency === undefined };
  if (missing.length) return { ...base, ready: [] as ReadyRow[], problems: [], skipped: [], names: [] as NewName[], sum: 0, noRate: 0, unknownCategories: [] as string[] };

  const t = imp.tenantId;
  const [currencies, categories, suppliers, aliases, pos] = await Promise.all([
    db.currency.findMany({ select: { code: true } }),
    db.category.findMany({ where: { tenantId: t }, select: { id: true, code: true, name: true } }),
    db.supplier.findMany({ where: { tenantId: t }, select: { id: true, name: true, tradingName: true, number: true, erpNumber: true } }),
    db.supplierAlias.findMany({ where: { tenantId: t }, select: { name: true, supplierId: true } }),
    // Sent orders are already counted by the app itself.
    db.purchaseOrder.findMany({ where: { tenantId: t, companyId: imp.companyId, sentAt: { not: null }, status: { not: "CANCELLED" } }, select: { number: true } }),
  ]);
  const known = new Set(currencies.map((c) => c.code));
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

  const ready: ReadyRow[] = [], problems: { row: number; message: string }[] = [], skipped: { row: number; message: string }[] = [];
  const unknown = new Map<string, NewName>(), unknownCategories = new Set<string>();
  body.forEach((r, i) => {
    const row = imp.headerRow + i + 2;
    const text = (f: Field, max = 100) => cell(r, f).slice(0, max) || null;
    const name = cell(r, "supplier"), number = cell(r, "supplierNumber");
    const bad = (message: string) => void problems.push({ row, message });
    if (!name && !cell(r, "date")) return bad("No supplier and no date. If this is a total or an empty row, you can ignore it.");
    if (!name) return bad("The supplier is missing.");
    if (!cell(r, "date")) return bad("The date is missing.");
    const date = readDate(cell(r, "date"), order);
    if (!date) return bad(`“${cell(r, "date").slice(0, 30)}” is not a date. Use for example 2026-01-31.`);
    if (date.getTime() > tomorrow) return bad(`The date ${date.toISOString().slice(0, 10)} is in the future.`);
    if (date.getUTCFullYear() < 2000) return bad(`The date ${date.toISOString().slice(0, 10)} is too old.`);
    const amount = readNumber(cell(r, "amount"), decimal);
    if (amount === null) return bad(cell(r, "amount") ? `The amount “${cell(r, "amount").slice(0, 30)}” is not a number.` : "The amount is missing.");
    if (Math.abs(amount) >= 1e12) return bad("The amount is too large.");
    const currencyCode = col.currency === undefined ? options.currency! : readCurrency(cell(r, "currency"));
    if (!known.has(currencyCode)) return bad(currencyCode ? `The currency “${currencyCode.slice(0, 20)}” is not known. Use for example EUR.` : "The currency is missing.");
    const poNo = text("poNo", 60);
    if (poNo && poNumbers.has(poNo.toUpperCase())) return void skipped.push({ row, message: `${poNo} is already in this app.` });

    const key = aliasKey(name);
    const supplierId = (number && byNumber.get(number.toLowerCase())) || byName.get(key) || null;
    if (!supplierId) {
      const n = unknown.get(key) ?? { key, name: name.replace(/\s+/g, " ").slice(0, 200), rows: 0, suggestion: null, country: readCountry(cell(r, "country")), number: number || null };
      n.rows++; n.country ??= readCountry(cell(r, "country"));
      unknown.set(key, n);
    }
    const cat = text("category");
    const categoryId = cat ? catBy.get(plain(cat)) ?? null : null;
    if (cat && !categoryId) unknownCategories.add(cat);
    const extra = Object.fromEntries(extras.filter((x) => r[x.i]?.trim()).map((x) => [x.h.slice(0, 100), r[x.i].trim().slice(0, 500)]));
    const qty = readNumber(cell(r, "quantity"), qtyDecimal);
    ready.push({
      row, supplierKey: key, supplierId, date, amount: Math.round(amount * 100) / 100, currencyCode, quantity: qty !== null && Math.abs(qty) < 1e12 ? qty : null, categoryId, categoryText: categoryId ? null : cat,
      description: text("description", 500), itemNo: text("itemNo", 60), materialGroup: text("materialGroup", 60), glCode: text("glCode", 40), costCentre: text("costCentre", 40),
      department: text("department"), invoiceNo: text("invoiceNo", 60), poNo, extra: Object.keys(extra).length ? extra : null,
    });
  });

  // The same invoice line in an earlier upload is not counted twice.
  const invoices = [...new Set(ready.map((r) => r.invoiceNo).filter((x): x is string => !!x))];
  if (invoices.length) {
    const sameLine = (r: { supplierId: string | null; invoiceNo: string | null; date: Date; amount: unknown; itemNo: string | null; description: string | null }) =>
      [r.supplierId, r.invoiceNo, r.date.toISOString().slice(0, 10), Number(r.amount).toFixed(2), r.itemNo ?? "", r.description ?? ""].join("|");
    const earlier = new Map<string, number>();
    for (let i = 0; i < invoices.length; i += 5000) {
      for (const r of await db.spendRow.findMany({ where: { tenantId: t, companyId: imp.companyId, invoiceNo: { in: invoices.slice(i, i + 5000) } }, select: { supplierId: true, invoiceNo: true, date: true, amount: true, itemNo: true, description: true } })) {
        const k = sameLine(r);
        earlier.set(k, (earlier.get(k) ?? 0) + 1);
      }
    }
    if (earlier.size) {
      const keep = ready.filter((r) => {
        const k = r.supplierId && r.invoiceNo ? sameLine(r) : "", left = earlier.get(k) ?? 0;
        if (!left) return true;
        earlier.set(k, left - 1);
        skipped.push({ row: r.row, message: `Invoice ${r.invoiceNo} was already uploaded.` });
        return false;
      });
      ready.length = 0;
      for (const r of keep) ready.push(r);
    }
  }

  const match = nameMatcher(suppliers.map((s) => ({ id: s.id, names: [s.name, ...(s.tradingName ? [s.tradingName] : [])] })));
  const names = [...unknown.values()].map((n) => { const id = match(n.name); return { ...n, suggestion: id ? { id, name: nameOf.get(id)! } : null }; })
    .sort((a, b) => Number(!!b.suggestion) - Number(!!a.suggestion) || b.rows - a.rows);
  const convert = await loadConverter([company.currencyCode, ...ready.map((r) => r.currencyCode)]);
  let sum = 0, noRate = 0;
  for (const r of ready) { const v = convert(r.amount, r.currencyCode, company.currencyCode, r.date); if (v === null) noRate++; else sum += v; }
  return { ...base, ready, problems, skipped, names, sum, noRate, unknownCategories: [...unknownCategories] };
}

// New names in the file that mean the same company ("ACME Ltd", "ACME LTD.") become one supplier.
export const sameCompany = (name: string) => nameKey(name) || aliasKey(name);
