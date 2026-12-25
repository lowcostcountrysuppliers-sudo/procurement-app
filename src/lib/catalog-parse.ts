// Reads supplier price lists: finds the columns in English, German and Turkish, and turns the rows into items with prices.

import { columnFinder, dayOrder, decimalSign, headingCurrency, isBlank, plain, readCurrency, readDate, readNumber } from "@/lib/spend-parse";
import { partKey, readUnit, type Tier } from "@/lib/catalog-shared";

export const CATALOG_FIELDS = [
  { key: "partNo", label: "Supplier part number" },
  { key: "description", label: "Description" },
  { key: "price", label: "Unit price" },
  { key: "currency", label: "Currency" },
  { key: "unit", label: "Unit" },
  { key: "perQty", label: "Price is for this many" },
  { key: "erpPartNo", label: "ERP part number" },
  { key: "manufacturer", label: "Manufacturer" },
  { key: "manufacturerPartNo", label: "Manufacturer part number" },
  { key: "category", label: "Category" },
  { key: "minQty", label: "Minimum order quantity" },
  { key: "packSize", label: "Pack size" },
  { key: "fromQty", label: "Price from quantity" },
  { key: "leadTime", label: "Delivery time (days)" },
  { key: "validFrom", label: "Price valid from" },
  { key: "validTo", label: "Price valid until" },
  { key: "link", label: "Link" },
  { key: "picture", label: "Picture (web address)" },
] as const;
export type CatalogField = (typeof CATALOG_FIELDS)[number]["key"];
export type CatalogColumns = Partial<Record<CatalogField, number>>;
export type CatalogOptions = { columns: CatalogColumns; currency?: string; unit?: string; noTiers?: boolean; remembered?: boolean };

// The best name comes first: a file can have a list price and a net price.
const NAMES: Record<CatalogField, string> = {
  partNo: "supplierpartnumber supplierpartno supplieritemnumber supplieritemno suppliersku vendorpartnumber vendorpartno vendoritemnumber partnumber partno partnr part articlenumber articleno articlecode article itemnumber itemno itemcode itemid item sku productcode productnumber productno productid ordercode catalognumber cataloguenumber catalogno artikelnummer artikelnr artnr artno lieferantenartikelnummer bestellnummer bestellnr teilenummer teilenr urunkodu urunno stokkodu stokno parcano parcanumarasi parcakodu tedarikciparcano malzemekodu kod code reference referenz ref",
  description: "description itemdescription productdescription articledescription productname itemname articlename materialdescription shorttext longtext bezeichnung artikelbezeichnung beschreibung produktbezeichnung kurztext aciklama urunadi urunaciklamasi malzemeadi malzemeaciklamasi stokadi tanim product name text",
  price: "netprice netunitprice yournetprice yourprice unitprice unitpricenet priceperunit priceeach priceperpiece price newprice listprice unitlistprice salesprice nettopreis stuckpreis einzelpreis ihrpreis preis neuerpreis preisprostuck preisstuck listenpreis verkaufspreis netfiyat birimfiyat birimfiyati fiyat fiyati yenifiyat satisfiyati listefiyati",
  currency: "currency currencycode curr ccy pricecurrency wahrung waehrung parabirimi doviz dovizcinsi",
  unit: "unit uom unitofmeasure measure orderunit salesunit einheit mengeneinheit me birim olcubirimi",
  perQty: "priceunit priceper pricebasis priceisforthismany per preiseinheit pe preisbasis fiyatbirimi",
  erpPartNo: "erppartnumber erppartno erpnumber erpno erpitemnumber yourpartnumber yourpartno youritemnumber yourmaterialnumber customerpartnumber customerpartno customeritemnumber customermaterialnumber buyerpartnumber buyerpartno buyersitemnumber internalpartnumber ouritemnumber ourpartnumber sapnumber sapno sapmaterialnumber materialnumber materialno material ihreartikelnummer ihreartikelnr kundenartikelnummer kundenartikelnr kundenmaterialnummer eigeneartikelnummer materialnummer materialnr musteriparcano musteriurunkodu musteristokkodu erpkodu erpstokkodu sizinkodunuz malzemeno",
  manufacturer: "manufacturer manufacturername brand make mfr mfg hersteller marke uretici ureticiadi marka",
  manufacturerPartNo: "manufacturerpartnumber manufacturerpartno manufacturerpn mfrpartnumber mfrpartno mfgpartnumber mfgpartno mpn oempartnumber oemnumber oemno herstellerteilenummer herstellernummer herstellerartikelnummer herstellerartikelnr ureticiparcano ureticikodu ureticiparcakodu oemkodu",
  category: "category categorycode categoryname productgroup productcategory commodity warengruppe kategorie produktgruppe artikelgruppe kategori urungrubu",
  minQty: "minimumorderquantity minorderquantity minorderqty minimumorder minorder moq minimumquantity minquantity minqty mindestbestellmenge mindestmenge mbm minimumsiparismiktari minsiparismiktari minimumsiparis minsiparis asgarisiparis",
  packSize: "packsize vpe packingsize packagingunit packageunit packquantity packqty packageqty packagequantity pack package packing qtyperpack piecesperpack boxquantity orderinmultiplesof multiple verpackungseinheit verpackungsmenge packungsgrosse gebinde paketici paketadedi paketmiktari ambalajmiktari koliici",
  fromQty: "pricefromquantity fromquantity fromqty quantityfrom qtyfrom scalequantity scaleqty pricebreakquantity pricebreakqty breakquantity breakqty abmenge staffelmenge staffel miktardan baslangicmiktari",
  leadTime: "deliverytime deliverytimedays deliverydays leadtime leadtimedays leaddays deliveryindays lieferzeit lieferzeittage lieferzeitintagen teslimsuresi teslimatsuresi temin teminsuresi termin",
  validFrom: "pricevalidfrom validfrom valid effectivefrom effectivedate pricedate startdate gultigab gultigvon gecerlilikbaslangici gecerlilikbaslangic baslangictarihi",
  validTo: "pricevaliduntil validuntil validto validthrough expirydate expires expirationdate enddate gultigbis gecerlilikbitisi gecerliliktarihi gecerlilikbitis bitistarihi",
  link: "link url web website webaddress productpage productlink producturl urunlinki",
  picture: "pictureurl picturelink imageurl imagelink photourl picture image photo bildurl bildlink bild foto gorselurl gorsellinki gorsel resimurl resimlinki resim",
};
const byName = columnFinder(NAMES), PRICE_WORD = /price|preis|fiyat|cost/;
export function findCatalogColumns(rows: string[][]) {
  const found = byName(rows), used = new Set(Object.values(found.columns));
  // "New price 2027" or "Preis pro 1000 Stück": not a known name, but clearly the price.
  if (found.columns.price === undefined) {
    const i = (rows[found.headerRow] ?? []).findIndex((h, i) => !used.has(i) && PRICE_WORD.test(plain(h)) && tierQty(h) === null && !/valid|gultig|gecerli|date|datum|tarih|einheit|unit$|birimi$|group|gruppe|change|%/.test(plain(h)));
    if (i >= 0) found.columns.price = i;
  }
  return found;
}
// "$" alone is the supplier's own dollar, or the US dollar.
const dollar = (raw: string, supplier: string | null) => (!raw.includes("$") ? null : ["AUD", "CAD", "HKD", "NZD", "SGD", "MXN"].includes(supplier ?? "") ? supplier : "USD");

const count = (s: string) => Number(s.replace(/[.,\s]/g, ""));
// "Price from 1,000 pcs", "ab 100 Stück", "100+", "100 adet ve üzeri", "Price 100-499" → the quantity the price starts at.
export function tierQty(head: string): number | null {
  const h = plain(head).replace(/\s+/g, " ").trim();
  if (/%|valid|gultig|gecerli|\d{1,2}[./]\d{1,2}[./]\d{2,4}/.test(h)) return null;
  const num = "(\\d{1,3}(?:[., ]\\d{3})+|\\d+)";
  const m = h.match(new RegExp(`(?:\\bfrom|\\bab|\\bstarting at|>=|>|≥)\\s*${num}(?![\\d.,])`)) ?? h.match(new RegExp(`${num}\\s*(?:pcs|pieces|units|stk|st|stuck|adet)?\\s*(?:\\+|ve uzeri|and more|and up|or more|oder mehr)`))
    ?? (PRICE_WORD.test(h) || /^[\d.,]+\s*(?:-|–|to|bis)\s*[\d.,]+$/.test(h) ? h.match(new RegExp(`${num}\\s*(?:-|–|to|bis)\\s*\\d+`)) : null);
  if (!m) return null;
  const q = count(m[1]), unitWord = /pcs|pieces|units|\bstk|\bst\b|stuck|adet|\+|qty|quantity|menge/.test(h);
  // "Price from 2027" is a year, not a quantity.
  return q >= 1 && !(q >= 2020 && q <= 2040 && !unitWord) ? q : null;
}
// "Price per 100 pcs", "Preis / 1000" → the price is for that many.
export const headingPer = (head: string) => { const m = plain(head).match(/(?:\bper|\bpro|\bje|\/)\s*(\d{1,3}(?:[.,]\d{3})+|\d+)\b/); return m && PRICE_WORD.test(plain(head)) ? Math.max(1, count(m[1])) : 1; };

export type PriceRow = {
  row: number; partNo: string; key: string; description: string | null; price: number | null; tiers: Tier[]; currency: string | null; unit: string | null;
  erpPartNo: string | null; manufacturer: string | null; manufacturerPartNo: string | null; category: string | null; minQty: number | null; packSize: number | null;
  leadTimeDays: number | null; validFrom: Date | null; validTo: Date | null; link: string | null; picture: string | null;
};
export type Problem = { row: number; message: string };

const SIX = 1_000_000;
export const round6 = (v: number) => Math.round((v + Number.EPSILON) * SIX) / SIX;
const days = (raw: string) => {
  const nums = [...raw.matchAll(/\d+/g)].map((m) => Number(m[0]));
  if (!nums.length) return null;
  const d = Math.max(...nums) * (/week|woche|hafta|\bwk/.test(plain(raw)) ? 7 : /month|monat|\bay\b/.test(plain(raw)) ? 30 : 1);
  return d <= 1000 ? d : null;
};
export function readLink(raw: string) {
  const v = raw.trim(), url = /^www\./i.test(v) ? `https://${v}` : v;
  return /^https?:\/\/\S+$/i.test(url) && url.length <= 1000 ? url : null;
}

// Which quantity price columns the file has, and the columns of the prices.
export function priceColumns(head: string[], o: CatalogOptions) {
  const used = new Set(Object.entries(o.columns).filter(([k]) => k !== "price").map(([, v]) => v));
  const tiers = head.flatMap((h, column) => { const qty = used.has(column) ? null : tierQty(h); return qty === null ? [] : [{ column, qty }]; }).sort((a, b) => a.qty - b.qty);
  let base = o.columns.price;
  // Without a normal price column the smallest quantity price is the normal price.
  if (base === undefined && tiers.length && !o.noTiers) base = tiers[0].column;
  return { base, tiers: o.noTiers ? [] : tiers.filter((t) => t.column !== base), found: tiers.length, baseQty: tiers.find((t) => t.column === base)?.qty ?? null };
}

export function readPriceList(head: string[], body: string[][], nums: number[], o: CatalogOptions, isCsv: boolean, currencies: Set<string>, supplierCurrency: string | null) {
  const c = o.columns, problems: Problem[] = [];
  const cell = (r: string[], k: CatalogField) => { const v = c[k] === undefined ? "" : (r[c[k]!] ?? "").trim(); return isBlank(v) ? "" : v; };
  const column = (i: number | undefined) => (i === undefined ? [] : body.map((r) => r[i] ?? ""));
  const prices = priceColumns(head, o);
  const priceSign = decimalSign([prices.base, ...prices.tiers.map((t) => t.column)].flatMap(column), isCsv);
  const sign = Object.fromEntries((["perQty", "minQty", "packSize", "fromQty"] as const).map((k) => [k, decimalSign(column(c[k]), isCsv)]));
  const order = dayOrder([...column(c.validFrom), ...column(c.validTo)], "dmy");
  const amount = (r: string[], k: "perQty" | "minQty" | "packSize" | "fromQty") => { const n = readNumber(cell(r, k).replace(/^\D+|[^\d.,]+.*$/g, ""), sign[k]); return n !== null && n > 0 && n < 1e12 ? n : null; };
  const headCurrency = prices.base === undefined ? null : headingCurrency(head[prices.base] ?? "", currencies) ?? dollar(head[prices.base] ?? "", supplierCurrency);
  const text = (v: string, max: number) => v.replace(/\s+/g, " ").slice(0, max) || null;
  let headings = 0;

  const groups = new Map<string, (PriceRow & { from: number | null })[]>();
  body.forEach((r, i) => {
    const row = nums[i], partNo = cell(r, "partNo").replace(/\s+/g, " "), raw = prices.base === undefined ? "" : (r[prices.base] ?? "").trim();
    const fail = (message: string) => void problems.push({ row, message });
    if (!partNo && (isBlank(raw) || readNumber(raw, priceSign) === null)) { headings++; return; } // group headings and notes between the items
    if (!partNo) return fail("No supplier part number");
    // Group headings can stand in the first column, so a row with one single value is not an item.
    if (prices.base !== undefined && isBlank(raw) && r.filter((v) => !isBlank(v)).length <= 1) { headings++; return; }
    if (partNo.length > 60) return fail(`The part number is longer than 60 characters: ${partNo.slice(0, 40)}…`);
    let price: number | null = null, currency: string | null = null;
    const tiers: Tier[] = [];
    if (prices.base !== undefined) {
      const per = amount(r, "perQty") ?? headingPer(head[prices.base]);
      const n = readNumber(raw, priceSign);
      if (isBlank(raw)) return fail(`${partNo} has no price`);
      if (n === null) return fail(`${partNo}: “${raw.slice(0, 40)}” is not a price`);
      if (n <= 0) return fail(`${partNo}: the price is ${n === 0 ? "0" : "below 0"}`);
      if (n > 1e9) return fail(`${partNo}: the price ${raw.slice(0, 30)} is too high`);
      price = round6(n / per);
      if (!price) return fail(`${partNo}: the price is too small`);
      for (const t of prices.tiers) {
        const v = readNumber((r[t.column] ?? "").trim(), priceSign);
        if (v !== null && v > 0) tiers.push({ qty: t.qty, price: round6(v / (amount(r, "perQty") ?? headingPer(head[t.column]))) });
      }
      const own = cell(r, "currency"), symbol = headingCurrency(raw.toUpperCase(), currencies) ?? dollar(raw, supplierCurrency);
      currency = own ? readCurrency(own) : symbol ?? headCurrency ?? o.currency ?? supplierCurrency;
      if (!currency) return fail(`${partNo} has no currency`);
      if (!currencies.has(currency)) return fail(`${partNo}: the currency “${own.slice(0, 20)}” is not known`);
    }
    const date = (k: "validFrom" | "validTo") => { const v = cell(r, k); return v ? readDate(v, order) ?? false : null; };
    const validFrom = date("validFrom"), validTo = date("validTo");
    if (validFrom === false || validTo === false) return fail(`${partNo}: “${cell(r, validFrom === false ? "validFrom" : "validTo").slice(0, 30)}” is not a date`);
    if (validFrom && validTo && validTo < validFrom) return fail(`${partNo}: the price ends before it starts`);
    const item = {
      row, partNo, key: partKey(partNo), price, tiers, currency, validFrom, validTo, from: amount(r, "fromQty"),
      description: text(cell(r, "description"), 500), unit: cell(r, "unit") ? readUnit(cell(r, "unit")) : null, erpPartNo: text(cell(r, "erpPartNo"), 60),
      manufacturer: text(cell(r, "manufacturer"), 100), manufacturerPartNo: text(cell(r, "manufacturerPartNo"), 60), category: text(cell(r, "category"), 200),
      minQty: amount(r, "minQty") ?? (c.price === undefined && (prices.baseQty ?? 0) > 1 ? prices.baseQty : null), packSize: amount(r, "packSize"), leadTimeDays: days(cell(r, "leadTime")), link: readLink(cell(r, "link")), picture: readLink(cell(r, "picture")),
    };
    groups.set(item.key, [...(groups.get(item.key) ?? []), item]);
  });

  const items: PriceRow[] = [];
  let repeated = 0;
  for (const list of groups.values()) {
    const first = list[0];
    let merged: PriceRow = first;
    // The same number on several rows with different quantities: one item with quantity prices.
    const qty = (x: (typeof list)[number]) => x.from ?? x.minQty ?? 1;
    if (list.length > 1 && new Set(list.map(qty)).size === list.length && list.every((x) => x.price !== null && x.currency === first.currency)) {
      const sorted = [...list].sort((a, b) => qty(a) - qty(b)), [low, ...more] = sorted;
      merged = { ...low, tiers: more.map((x) => ({ qty: qty(x), price: x.price! })), minQty: low.from === null ? low.minQty : low.minQty ?? (low.from > 1 ? low.from : null) };
    } else for (const x of list.slice(1)) {
      if (x.price === first.price && x.currency === first.currency) repeated++;
      else problems.push({ row: x.row, message: `${x.partNo} is already on row ${first.row} with another price. Row ${first.row} is used` });
    }
    // A quantity price below or at the minimum quantity, or the same as the price before it, says nothing new.
    let last = merged.price;
    const tiers = [...merged.tiers].sort((a, b) => a.qty - b.qty).filter((t) => { if (t.price === last || t.qty <= 1) return false; last = t.price; return true; }).slice(0, 20);
    items.push({ ...merged, tiers });
  }
  problems.sort((a, b) => a.row - b.row);
  return { items, problems, headings, repeated, prices };
}
