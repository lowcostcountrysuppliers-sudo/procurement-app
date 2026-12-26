// Reads purchase lists exported from other systems: finds the columns, numbers and dates, whatever the language or format.

import { CURRENCIES } from "@/lib/reference-data";

// A company with accounts in lira still compares years in a stable currency, unless it chooses another one in Settings.
export const spendCurrencyOf = (chosen: string | null, company: string) => chosen ?? (company === "TRY" ? "EUR" : company);

export const FIELDS = [
  { key: "supplier", label: "Supplier", required: true },
  { key: "date", label: "Date", required: true },
  { key: "amount", label: "Amount without tax", required: true },
  { key: "currency", label: "Currency", required: true },
  { key: "supplierNumber", label: "Supplier number", required: false },
  { key: "country", label: "Supplier country", required: false },
  { key: "category", label: "Category", required: false },
  { key: "description", label: "Description", required: false },
  { key: "itemNo", label: "Item number", required: false },
  { key: "materialGroup", label: "Material group", required: false },
  { key: "quantity", label: "Quantity", required: false },
  { key: "glCode", label: "GL account", required: false },
  { key: "costCentre", label: "Cost centre", required: false },
  { key: "department", label: "Department", required: false },
  { key: "invoiceNo", label: "Invoice number", required: false },
  { key: "poNo", label: "PO number", required: false },
  { key: "paymentTerm", label: "Payment terms", required: false },
  { key: "buyer", label: "Buyer", required: false },
] as const;
export type Field = (typeof FIELDS)[number]["key"];
export type Columns = Partial<Record<Field, number>>;

// Headings people use, in English, German and Turkish; compared without spaces, signs and accents.
const NAMES: Record<Field, string> = {
  supplier: "supplier suppliername vendor vendorname supplierlegalname nameofsupplier nameofvendor creditor creditorname company lieferant lieferantenname kreditor tedarikci tedarikciadi tedarikciunvani satici cari cariadi cariunvan unvan firma firmaadi name1 name",
  date: "date invoicedate postingdate purchasedate orderdate podate purchaseorderdate documentdate bookingdate datum rechnungsdatum buchungsdatum belegdatum bestelldatum tarih faturatarihi siparistarihi kayittarihi",
  amount: "amountwithoutvat amountexcludingvat amountexclvat amountexvat netamount netvalue netvalueamount amountnet net nettotal nettobetrag nettowert netto nettutar kdvharictutar kdvsiztutar matrah amount value total spend spendamount totalspend pospend invoicespend invoiceamount invoicevalue lineamount linetotal linevalue ordervalue netordervalue poamount povalue extendedprice betrag wert tutar toplam toplamtutar",
  currency: "currency currencycode curr ccy crcy waehrung wahrung wrg parabirimi doviz dovizcinsi dovizkodu kur documentcurrency transactioncurrency invoicecurrency pocurrency localcurrency originalcurrency",
  supplierNumber: "suppliernumber supplierno supplierid suppliercode vendornumber vendorno vendorid vendorcode vendor# erpnumber erpsuppliernumber lieferantennummer lieferantennr kreditornummer tedarikcino tedarikcikodu carikod carikodu saticikodu",
  country: "suppliercountry suppliercountrycode vendorcountry vendorcountrycode country countrycode costcompetitivecountry land ulke ulkekodu",
  category: "category categorycode categoryname commodity spendcategory purchasingcategory kategorie warenkategorie kategori kategoriadi",
  description: "description text itemdescription itemtext linedescription polinedescription polinedescriptionen descriptionen itemdescriptionen polinetext polinedesc itemdesc materialdesc podescription invoicedescription details shorttext materialdescription bezeichnung beschreibung kurztext aciklama tanim malzemeaciklamasi urunadi stokadi",
  itemNo: "itemno itemnumber item itemcode material materialnumber materialno sku partnumber partno article articleno artikelnummer artikelnr materialnummer malzemeno malzemekodu stokkodu urunkodu",
  materialGroup: "materialgroup matlgroup itemgroup itemgroupno materialgroupno productgroup maingroup warengruppe materialgruppe malzemegrubu stokgrubu urungrubu",
  quantity: "quantity qty quantityordered poquantity orderquantity invoicedquantity menge anzahl miktar adet",
  glCode: "glaccount gl glcode glaccountcode generalledgeraccount ledgeraccount accountcode account nominalcode sachkonto konto hesap hesapkodu muhasebekodu",
  costCentre: "costcentre costcenter costcentrecode costcentercode cc kostenstelle masrafmerkezi masrafyeri",
  department: "department dept businessunit abteilung departman bolum birim",
  invoiceNo: "invoicenumber invoiceno invoice documentnumber documentno rechnungsnummer rechnungsnr belegnummer faturano faturanumarasi belgeno",
  poNo: "ponumber pono poid po purchaseorder purchaseordernumber purchaseorderno purchasingdocument ordernumber orderno bestellnummer bestellung siparisno siparisnumarasi",
  paymentTerm: "paymentterms paymentterm paymenttermno paymenttermcode paymenttermdescription paymenttermsdescription paymentcondition paymentconditions termsofpayment paymentdays zahlungsbedingung zahlungsbedingungen zahlungsziel betalingsbetingelse betalingsbetingelser odemekosulu odemekosullari odemevadesi vade vadegun",
  buyer: "buyer buyername purchaser purchasername einkaufer einkaufername indkober satinalmaci satinalmasorumlusu satinalmauzmani purchasinggroup einkaufergruppe",
};

// Lower case without accents: "Tedarikçi" → "tedarikci", "Größe" → "grosse".
export const plain = (s: string) =>
  s.replace(/[İIı]/g, "i").toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/ł/g, "l").replace(/æ/g, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const heading = (s: string) => plain(s).replace(/\(.*?\)/g, "").replace(/[^a-z0-9#]/g, "");

// "Amount EUR" or "Net value in USD" is looked up without the currency when the full heading is not known.
const MONEY = new RegExp(`(?<![A-Za-z])(?:in[ _])?(?:${CURRENCIES.map((c) => c.code).join("|")}|TL)(?![A-Za-z])|[€$£₺]`, "g");

// Many systems write "-" or "n/a" when they mean "empty".
export const isBlank = (v: string | undefined) => !v || /^(?:[-–—.?]+|(?:.*\s)?#?\(?n\/a\)?|#(?:ref|value|name|null|div\/0)[!?]?|null|none|\(blank\)|\(empty\))$/i.test(v.trim()) || !v.trim();

// "PO Spend (DKK)" → DKK. Only codes the app knows, written in capitals, or a currency sign.
export function headingCurrency(h: string, known: Set<string>): string | null {
  for (const m of h.matchAll(/(?<![A-Za-z])[A-Z]{2,3}(?![A-Za-z])|[€£₺]/g)) { const c = readCurrency(m[0]); if (known.has(c)) return c; }
  return null;
}
// "Spend Original Currency" belongs to "Original Currency", and not to a plain "Spend" that was already converted.
const KINDS: [string, RegExp][] = [["original", /\b(?:original|orig|foreign|transaction|trans|fw|fremdwahrung|islem)\b/], ["document", /\b(?:document|doc|belegwahrung|belge)\b/], ["local", /\b(?:local|lc|hauswahrung|yerel)\b/]];
const kindOf = (h: string) => KINDS.find(([, re]) => re.test(plain(h).replace(/[^a-z0-9]+/g, " ")))?.[0] ?? null;
export const sameKind = (amount: string, currency: string) => {
  const a = kindOf(amount), c = kindOf(currency);
  return a === c || (a === null && c === "document") || (a === "document" && c === null);
};
const AMOUNT = /spend|amount|value|betrag|wert|tutar|\bnet\b/;
export const amountOfKind = (head: string[], currency: string) => head.findIndex((h) => AMOUNT.test(plain(h)) && kindOf(h) !== null && kindOf(h) === kindOf(currency) && h !== currency);

// Columns that can hold the supplier's name, for example "Vendor" beside "Supplier".
const SUPPLIER = new Set(NAMES.supplier.split(" ").filter((n) => !/^(?:company|cari|unvan|firma|name1?|satici)$/.test(n)));
export const supplierColumns = (head: string[]) => head.flatMap((h, i) => (SUPPLIER.has(heading(h)) ? [i] : []));

// Files often hold the terms twice, as a code and as a text; the caller takes the one it can read best.
export const termColumns = (head: string[]) => head.flatMap((h, i) => (/payment(?:term|condition)|termsofpayment|zahlungsbeding|zahlungsziel|betalingsbeting|odeme(?:kosul|vade)/.test(heading(h)) ? [i] : []));

export const headKey = (head: string[]) => head.map((h) => plain(h).trim()).join("|");

// The heading row is the one among the first rows with the most names we know.
export const findColumns = columnFinder(NAMES);
export function columnFinder<F extends string>(names: Record<F, string>) {
  const lookup = new Map<string, F>(), order = new Map<F, string[]>();
  for (const f of Object.keys(names) as F[]) { order.set(f, names[f].split(" ")); for (const n of order.get(f)!) if (!lookup.has(n)) lookup.set(n, f); }
  const known = (cell: string) => { const h = heading(cell); return lookup.has(h) ? h : heading(cell.replace(MONEY, "")); };
  return (rows: string[][]): { headerRow: number; columns: Partial<Record<F, number>> } => {
    let best = { headerRow: 0, columns: {} as Partial<Record<F, number>>, n: 0 };
    rows.slice(0, 15).forEach((r, headerRow) => {
      const columns: Partial<Record<F, number>> = {}, rank: Partial<Record<F, number>> = {};
      r.forEach((cell, i) => {
        const h = known(cell), f = lookup.get(h);
        if (!f) return;
        const below = rows.slice(headerRow + 1, headerRow + 40);
        if (below.length >= 5 && below.every((x) => isBlank(x[i]))) return; // a column without any values
        const pos = order.get(f)!.indexOf(h); // "Net amount" wins over "Total" when a file has both
        if (columns[f] === undefined || pos < rank[f]!) { columns[f] = i; rank[f] = pos; }
      });
      const n = Object.keys(columns).length;
      if (n > best.n) best = { headerRow, columns, n };
    });
    return { headerRow: best.headerRow, columns: best.columns };
  };
}

// ---- Numbers ----
// Decides from the whole column whether "." or "," marks the decimals.
export function decimalSign(values: string[], isCsv: boolean): "." | "," {
  let dot = 0, comma = 0, threeDot = 0, threeComma = 0;
  for (const raw of values) {
    const v = raw.replace(/[^\d.,]/g, "");
    const d = v.lastIndexOf("."), c = v.lastIndexOf(",");
    if (d < 0 && c < 0) continue;
    if (d >= 0 && c >= 0) { if (d > c) dot++; else comma++; continue; }
    const sign = d >= 0 ? "." : ",", parts = v.split(sign);
    if (parts.length > 2) { if (sign === ".") comma++; else dot++; } // 1.234.567
    else if (parts[1].length !== 3 || parts[0] === "0" || parts[0].length > 3) { if (sign === ".") dot++; else comma++; }
    else if (sign === ".") threeDot++; else threeComma++;
  }
  if (dot !== comma) return dot > comma ? "." : ",";
  // Only values like "1.234": thousands in a text file, decimals in a real Excel number.
  if (threeDot && !threeComma) return isCsv ? "," : ".";
  return ".";
}
export function readNumber(raw: string, decimal: "." | ","): number | null {
  let v = raw.trim();
  if (!v) return null;
  if (/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(v)) return Number(v);
  const negative = /^\(.*\)$/.test(v) || /^[^\d]*-/.test(v) || /-$/.test(v);
  v = v.replace(/[()\s\u00a0'’+-]/g, "").replace(/^[^\d.,]+|[^\d.,]+$/g, "");
  if (!/^[\d.,]*\d[\d.,]*$/.test(v)) return null;
  const other = decimal === "." ? "," : ".";
  v = v.split(other).join("");
  if (v.split(decimal).length > 2) return null;
  const n = Number(v.replace(decimal, "."));
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

// ---- Dates ----
export type DayOrder = "dmy" | "mdy";
export function dayOrder(values: string[], fallback: DayOrder): DayOrder {
  for (const v of values) {
    const m = v.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-]\d{2,4}\b/);
    if (m && +m[1] > 12) return "dmy";
    if (m && +m[2] > 12) return "mdy";
  }
  return fallback;
}
const utc = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t : null;
};
export function readDate(raw: string, order: DayOrder): Date | null {
  const v = raw.trim();
  let m = v.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:\D|$)/) ?? v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return utc(+m[1], +m[2], +m[3]);
  if (/^\d{5}(\.\d+)?$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86_400_000); // Excel's own date number
  m = v.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:\D|$)/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    // A dot is never used for month-first dates.
    return order === "mdy" && !v.includes(".") ? utc(y, +m[1], +m[2]) : utc(y, +m[2], +m[1]);
  }
  if (!/[a-z]/i.test(v) || !/\d{4}/.test(v)) return null;
  const d = new Date(v); // "3 Jan 2025"
  return Number.isNaN(d.getTime()) ? null : utc(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

// ---- Payment terms ----
// "14 days 2%, 30 days net" → 30 days; "Lb. måned + 60 dage" → 60 days from the end of the month. Null when the text does not say it.
export type Term = { days: number; endOfMonth: boolean };
const DAYS = /(?<!\d)(?<!\d[.,])(\d{1,3})\s*-?\s*(?:days?|d|t|tag|tage|tagen|dage?|dagar|dagen|gun|gunluk|gunde|jours?|giorni|dias|dni|dk|enu|deu)(?![a-z])/g;
const MONTHS = /(?<![\d.,])(\d{1,2})\s*(?:months?|monate?n?|maneder|ay)(?![a-z])/g;
// ("30 DK 10D": some systems add a language code to the days.)
// Without a word for "days" only the usual numbers count: "Net 30", "LB60 DK", "2/10 n 30".
const USUAL = new Set([7, 8, 10, 14, 15, 20, 21, 25, 28, 30, 35, 40, 42, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 120, 150, 180]);
const SHORT = /(?<![a-z0-9.,])(?:(?:net|netto|nett|n|lb|cm|eom)[\s/+]*)?(\d{1,3})(?![\d.,a-z])/g;
const END_OF_MONTH = /\b(?:eom|cm|lb\d*|lbd|lobende)\b|\b(?:end|close) of (?:the )?(?:\w+ )?month|\bend (?:in|of) \d+ months?|(?:current|following|next) month|month end|monatsende|folgemonat|ultimo|ay sonu|fin de mois/;
const NOW = /immediate|\bcash\b(?! discount)|kontant|^kt\b|sofort|prepay|advance|vorkasse|vorauskasse|pesin|(?:up)?on receipt|at sight|\bcod\b/;
export function readTerm(raw: string | null | undefined): Term | null {
  if (!raw || isBlank(raw)) return null;
  const v = plain(raw).replace(/[-+]?\d+(?:[.,]\d+)?\s*%/g, " ");
  const numbers = (re: RegExp, times = 1) => [...v.matchAll(re)].map((m) => Number(m[1]) * times);
  // An early payment with a discount always has fewer days, so the largest number is the real term.
  const days = numbers(DAYS), endOfMonth = END_OF_MONTH.test(v);
  if (!days.length) days.push(...numbers(MONTHS, 30));
  if (!days.length) days.push(...[...v.matchAll(/(\d{1,2})(?:st|nd|rd|th)\b/g)].map((m) => Number(m[1])));
  if (!days.length) days.push(...numbers(SHORT).filter((n) => USUAL.has(n)));
  if (!days.length && /(?:next|following|a|one) month|folgemonat/.test(v)) days.push(30);
  if (days.length) { const max = Math.max(...days); return max <= 365 ? { days: max, endOfMonth } : null; }
  return NOW.test(v) ? { days: 0, endOfMonth: false } : null;
}
export const termKey = (t: Term) => `${t.days}${t.endOfMonth ? "e" : ""}`;
export const termName = (t: Term) => (t.days === 0 && !t.endOfMonth ? "Immediately" : `${t.days} days${t.endOfMonth ? " end of month" : ""}`);

const CURRENCY_WORDS: Record<string, string> = { "€": "EUR", EURO: "EUR", EUROS: "EUR", $: "USD", US$: "USD", DOLLAR: "USD", USDOLLAR: "USD", "£": "GBP", POUND: "GBP", STG: "GBP", "₺": "TRY", TL: "TRY", TRL: "TRY", LIRA: "TRY", RMB: "CNY" };
export const readCurrency = (raw: string) => { const v = raw.trim().toUpperCase().replace(/[\s.]/g, ""); return CURRENCY_WORDS[v] ?? v; };

// ---- Supplier names ----
const LEGAL = new Set("ltd limited gmbh mbh ag kg kgaa ohg ug inc incorporated llc llp lp plc corp corporation co company bv nv sa sas sarl srl spa ab as oy aps sp zoo z o a s ltdsti sti san tic ve ticaret sanayi anonim sirketi limitedsirketi the und and".split(" "));
export const aliasKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
export function nameKey(s: string) {
  const words = plain(s).replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
  const core = words.filter((w) => !LEGAL.has(w));
  return (core.length ? core : words).join(" ");
}
const pairs = (s: string) => { const t = s.replace(/ /g, ""), out = new Set<string>(); for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2)); return out; };

// Finds the supplier with the most similar name. Only good matches are returned; the user always confirms them.
export function nameMatcher(suppliers: { id: string; names: string[] }[]) {
  const list = suppliers.flatMap((s) => s.names.map((n) => nameKey(n)).filter((k) => k.length > 1).map((key) => ({ id: s.id, key, pairs: pairs(key) })));
  return (name: string): string | null => {
    const key = nameKey(name), mine = pairs(key);
    let best: { id: string; score: number } | null = null;
    for (const s of list) {
      let score: number;
      if (s.key === key) score = 1;
      else {
        const small = Math.min(mine.size, s.pairs.size), big = Math.max(mine.size, s.pairs.size);
        if (!small || small / big < 0.4) { if (!(small >= 4 && (s.key.startsWith(`${key} `) || key.startsWith(`${s.key} `)))) continue; }
        let same = 0;
        for (const p of mine) if (s.pairs.has(p)) same++;
        score = (2 * same) / (mine.size + s.pairs.size);
        if (small >= 4 && (s.key.startsWith(key) || key.startsWith(s.key))) score = Math.max(score, 0.8);
      }
      if (score >= 0.72 && (!best || score > best.score)) best = { id: s.id, score };
    }
    return best?.id ?? null;
  };
}
