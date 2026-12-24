import "server-only";
import sharp from "sharp";
import type { Reading } from "@/lib/receipt-ai";
import { scannedPages } from "@/lib/receipt-split";

// Azure AI Document Intelligence. The free plan (F0) reads 500 pages a month, files up to 4 MB, the first 2 pages, and one call per second.
const VERSION = "2024-11-30", MAX_BYTES = 4_000_000;
const endpoint = () => (process.env.AZURE_DI_ENDPOINT ?? "").trim().replace(/\/+$/, "");
export const azureReady = () => /^https:\/\//.test(endpoint()) && !!process.env.AZURE_DI_KEY;

export class AzureError extends Error {
  constructor(public status: number, code: string) { super(code); this.name = "AzureError"; }
}

type Money = { amount?: number; currencyCode?: string };
type Field = { valueString?: string; valueDate?: string; valueNumber?: number; valueCurrency?: Money; valueCountryRegion?: string; valueArray?: Field[]; valueObject?: Record<string, Field>; content?: string; confidence?: number };
export type AzureResult = { content?: string; pages?: { angle?: number }[]; documents?: { docType?: string; fields?: Record<string, Field> }[] };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The free plan allows one call of each kind per second, for all users together.
const next = { send: 0, get: 0 };
async function turn(kind: keyof typeof next) {
  const now = Date.now(), at = Math.max(now, next[kind]);
  next[kind] = at + 1100;
  await wait(at - now);
}

async function call(kind: keyof typeof next, url: string, init: RequestInit = {}) {
  for (let i = 0; ; i++) {
    await turn(kind);
    const res = await fetch(url, { ...init, headers: { "Ocp-Apim-Subscription-Key": process.env.AZURE_DI_KEY!.trim(), "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (res.ok) return res;
    if ((res.status === 429 || res.status >= 500) && i < 5) { await wait(Math.min(20, Number(res.headers.get("retry-after")) || 2 * (i + 1)) * 1000); continue; }
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
    throw new AzureError(res.status, body?.error?.code ?? "unknown");
  }
}

// Files over the limit of the free plan are made smaller.
async function fit(file: { data: Uint8Array; mime: string }, scan: Buffer | undefined) {
  if (file.data.length <= MAX_BYTES) return Buffer.from(file.data);
  const image = file.mime === "application/pdf" ? scan : Buffer.from(file.data);
  if (!image) throw new AzureError(413, "too large");
  return sharp(image).rotate().resize({ width: 3000, height: 3000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
}

export async function askAzure(file: { data: Uint8Array; mime: string }, types: string[]): Promise<Reading | null> {
  // A PDF made on a computer is an invoice, for example a phone bill or a flight. Scans and photos are receipts.
  const pdf = file.mime === "application/pdf", scan = pdf ? await scannedPages(file.data) : null, model = pdf && !scan ? "prebuilt-invoice" : "prebuilt-receipt";
  const base = endpoint(), data = await fit(file, scan?.[0]);
  const started = await call("send", `${base}/documentintelligence/documentModels/${model}:analyze?api-version=${VERSION}`, { method: "POST", body: JSON.stringify({ base64Source: data.toString("base64") }) });
  const at = started.headers.get("operation-location");
  if (!at || new URL(at).host !== new URL(base).host) throw new AzureError(502, "no result address"); // the key goes to our own address only
  for (let i = 0; i < 60; i++) {
    const job = (await (await call("get", at)).json()) as { status: string; analyzeResult?: AzureResult };
    if (job.status === "succeeded") {
      // Azure keeps the file for 24 hours unless it is deleted.
      void call("get", at, { method: "DELETE" }).catch(() => {});
      return fromAzure(job.analyzeResult ?? {}, types);
    }
    if (job.status === "failed" || job.status === "canceled") return null;
    await wait(500);
  }
  throw new AzureError(504, "timeout");
}

// ---------- From Azure's fields to ours ----------

const cent = (v: number) => Math.round(v * 100) / 100;
const COUNTRY: Record<string, string> = { TUR: "TRY", GBR: "GBP", USA: "USD", CHE: "CHF", POL: "PLN", DNK: "DKK", SWE: "SEK", NOR: "NOK", CZE: "CZK", HUN: "HUF", ROU: "RON" };
const EURO = ["DEU", "AUT", "FRA", "ITA", "ESP", "NLD", "BEL", "IRL", "PRT", "FIN", "GRC", "LUX", "SVK", "SVN", "EST", "LVA", "LTU", "HRV", "MLT", "CYP"];
const TYPES: [RegExp, RegExp][] = [
  [/hotel|lodging/i, /hotel/i], [/parking|toll/i, /parking/i], [/fuel|gas/i, /fuel/i], [/taxi|ride/i, /taxi/i], [/airline|flight/i, /flight/i], [/supplies|office/i, /office/i],
];

// VAT per rate. Till receipts often print only the total VAT and the rate behind each line, so the amounts are worked out and must fit to the cent.
export function vatOf(total: number | null, tax: number | null, details: { rate: number; amount: number }[], text: string, turkish: boolean) {
  if (tax === 0) return { vat: [], sure: true };
  const printed = [...new Set([...text.matchAll(/%\s?0?(\d{1,2})(?![\d.,])|(?<![\d.,])(\d{1,2})\s?%/g)].map((m) => Number(m[1] ?? m[2])))].filter((r) => (turkish ? [1, 10, 20].includes(r) : r > 0 && r < 30));
  if (total && tax) {
    const share = (r: number) => r / (100 + r), one = printed.filter((r) => Math.abs(total * share(r) - tax) <= 0.03);
    if (one.length === 1) return { vat: [{ rate: one[0], amount: tax }], sure: true };
    if (printed.length === 2) {
      const [a, b] = [...printed].sort((x, y) => x - y), gross = (tax - total * share(a)) / (share(b) - share(a));
      if (gross > 0 && gross < total) { const high = cent(gross * share(b)), low = cent(tax - high); return { vat: [{ rate: a, amount: low }, { rate: b, amount: high }].filter((v) => v.amount > 0), sure: true }; }
    }
  }
  const sum = cent(details.reduce((s, d) => s + d.amount, 0));
  if (details.length && (tax === null || Math.abs(sum - tax) <= 0.03)) return { vat: details, sure: tax !== null };
  return { vat: [], sure: tax === null && !details.length && !turkish };
}

export function fromAzure(result: AzureResult, types: string[]): Reading {
  const f = result.documents?.[0]?.fields ?? {}, text = result.content ?? "", unsure: Reading["unsure"] = [];
  const money = (...names: string[]) => names.map((n) => f[n]).find((x) => typeof x?.valueCurrency?.amount === "number");
  const turkish = f.CountryRegion?.valueCountryRegion === "TUR" || /KDV|₺|\bTOPLAM\b/.test(text);
  const total = money("Total", "InvoiceTotal", "AmountDue"), amount = total?.valueCurrency?.amount ?? null;
  const country = f.CountryRegion?.valueCountryRegion ?? "", currency = turkish ? "TRY" : total?.valueCurrency?.currencyCode ?? COUNTRY[country] ?? (EURO.includes(country) ? "EUR" : null);
  const shop = f.MerchantName ?? f.VendorName, day = f.TransactionDate ?? f.InvoiceDate;
  const paid = (f.Payments?.valueArray ?? []).map((p) => p.valueObject?.Amount?.valueCurrency?.amount).filter((v) => typeof v === "number");
  const details = (f.TaxDetails?.valueArray ?? []).flatMap((t) => {
    const o = t.valueObject ?? {}, a = o.Amount?.valueCurrency?.amount, raw = o.Rate?.valueNumber ?? parseFloat((o.Rate?.valueString ?? o.Rate?.content ?? "").replace(/[^\d.,]/g, "").replace(",", "."));
    return typeof a === "number" && a > 0 && raw > 0 ? [{ rate: raw < 0.5 ? cent(raw * 100) : raw, amount: a }] : [];
  });
  const { vat, sure } = vatOf(amount, money("TotalTax")?.valueCurrency?.amount ?? null, details, text, turkish);
  // The amount on the card slip is the best proof that the total was read correctly. Different means, for example, that points paid a part.
  if (amount !== null && (paid.length ? !paid.some((p) => p === amount) : (total?.confidence ?? 0) < 0.8)) unsure.push("total");
  if (day?.valueDate && (day.confidence ?? 0) < 0.7) unsure.push("date");
  if (shop && (shop.confidence ?? 0) < 0.5) unsure.push("merchant");
  if (!sure) unsure.push("vat");
  // The angle says how far the text is turned clockwise.
  const quarter = ((Math.round((result.pages?.[0]?.angle ?? 0) / 90) % 4) + 4) % 4;
  const kind = f.ReceiptType?.valueString ?? "";
  return {
    letters_point: (["up", "right", "down", "left"] as const)[quarter],
    vat_total: null, vat_rates: [], is_receipt: !!(amount || shop || day), merchant: shop?.valueString?.replace(/\s+/g, " ") ?? null, total: amount, currency, date: day?.valueDate ?? null, vat, other_tax: null, net: null,
    type: TYPES.filter(([k]) => k.test(kind)).map(([, name]) => types.find((t) => name.test(t))).find(Boolean) ?? null, unsure,
  };
}
