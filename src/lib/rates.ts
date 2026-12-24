import "server-only";
import { db } from "@/lib/db";
import { CURRENCIES } from "@/lib/reference-data";

// Daily euro reference rates of the European Central Bank: free, no key needed. Stored as 1 EUR = rate × currency.
const ECB = process.env.ECB_RATES_URL || "https://www.ecb.europa.eu/stats/eurofxref";
const HISTORY_FROM = "2010-01-01"; // older purchases use the first known rate
const DAY = 86_400_000;

export function parseEcb(xml: string, codes: Set<string>, from: string) {
  const out: { quote: string; rate: number; rateDate: Date }[] = [];
  for (const day of xml.split(/<Cube\s+time=/).slice(1)) {
    const date = day.match(/^["'](\d{4}-\d{2}-\d{2})["']/)?.[1];
    if (!date || date < from) continue;
    for (const m of day.matchAll(/currency=["']([A-Z]{3})["']\s+rate=["']([\d.]+)["']/g)) {
      const rate = Number(m[2]);
      if (codes.has(m[1]) && rate > 0) out.push({ quote: m[1], rate, rateDate: new Date(`${date}T00:00:00Z`) });
    }
  }
  return out;
}

// The last weekday whose rates should be out by now (the bank publishes around 16:00 in Frankfurt).
function expectedDate(now: Date) {
  let t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (now.getUTCHours() < 15) t -= DAY;
  while ([0, 6].includes(new Date(t).getUTCDay())) t -= DAY;
  return t;
}

// Called every hour. Does nothing while the stored rates are up to date.
export async function updateRates(now = new Date()) {
  const latest = await db.exchangeRate.findFirst({ where: { base: "EUR", source: "ECB" }, orderBy: { rateDate: "desc" }, select: { rateDate: true } });
  const known = new Set((await db.currency.findMany({ select: { code: true } })).map((c) => c.code));
  const codes = new Set(CURRENCIES.map((c) => c.code).filter((c) => c !== "EUR" && known.has(c)));
  // A new currency, or a longer history than before, needs the complete file once.
  const have = await db.exchangeRate.groupBy({ by: ["quote"], where: { base: "EUR", source: "ECB", quote: { in: [...codes] } }, _min: { rateDate: true } });
  const incomplete = have.length < codes.size || !have.some((h) => h._min.rateDate!.getTime() < Date.parse(HISTORY_FROM) + 30 * DAY);
  if (latest && !incomplete && latest.rateDate.getTime() >= expectedDate(now)) return { added: 0 };
  const file = !latest || incomplete || now.getTime() - latest.rateDate.getTime() > 80 * DAY ? "eurofxref-hist.xml" : "eurofxref-hist-90d.xml";
  const res = await fetch(`${ECB}/${file}`, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`The European Central Bank answered ${res.status}`);
  const rows = parseEcb(await res.text(), codes, HISTORY_FROM);
  if (!rows.length) throw new Error("The European Central Bank's file had no rates");
  let added = 0;
  for (let i = 0; i < rows.length; i += 2000) {
    added += (await db.exchangeRate.createMany({ data: rows.slice(i, i + 2000).map((r) => ({ ...r, base: "EUR", source: "ECB" })), skipDuplicates: true })).count;
  }
  return { added };
}

// A converter between currencies with the rate of the given day (or the last one before it). Null when no rate is known.
export async function loadConverter(currencies: Iterable<string>) {
  const need = [...new Set(currencies)];
  const quotes = need.length > 1 ? need.filter((c) => c !== "EUR") : [];
  const rows = quotes.length
    ? await db.$queryRaw<{ quote: string; rate: number; t: number }[]>`SELECT "quote", "rate"::float8 AS "rate", (extract(epoch FROM "rateDate") * 1000)::float8 AS "t" FROM "ExchangeRate" WHERE "base" = 'EUR' AND "quote" = ANY(${quotes}) ORDER BY "rateDate"`
    : [];
  const by = new Map<string, { t: number; rate: number }[]>();
  for (const r of rows) {
    if (!by.has(r.quote)) by.set(r.quote, []);
    by.get(r.quote)!.push({ t: r.t, rate: r.rate });
  }
  const perEuro = (c: string, t: number) => {
    if (c === "EUR") return 1;
    const list = by.get(c);
    if (!list) return null;
    let lo = 0, hi = list.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid].t <= t) lo = mid; else hi = mid - 1; }
    return list[lo].rate;
  };
  return (amount: number, from: string, to: string, date: Date) => {
    if (from === to) return amount;
    const a = perEuro(from, date.getTime()), b = perEuro(to, date.getTime());
    return a && b ? (amount / a) * b : null;
  };
}
