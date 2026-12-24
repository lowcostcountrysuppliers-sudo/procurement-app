import type { TaxKind } from "@/generated/prisma/client";

export const CURRENCIES = [
  { code: "GBP", name: "British pound", symbol: "£" },
  { code: "USD", name: "US dollar", symbol: "$" },
  { code: "EUR", name: "Euro", symbol: "€" },
  { code: "TRY", name: "Turkish lira", symbol: "₺" },
  { code: "CHF", name: "Swiss franc", symbol: "CHF" },
  { code: "PLN", name: "Polish zloty", symbol: "zł" },
  { code: "CNY", name: "Chinese yuan", symbol: "¥" },
  { code: "JPY", name: "Japanese yen", symbol: "¥", decimals: 0 },
  { code: "INR", name: "Indian rupee", symbol: "₹" },
  { code: "AUD", name: "Australian dollar", symbol: "A$" },
  { code: "BGN", name: "Bulgarian lev", symbol: "BGN" },
  { code: "BRL", name: "Brazilian real", symbol: "R$" },
  { code: "CAD", name: "Canadian dollar", symbol: "C$" },
  { code: "CZK", name: "Czech koruna", symbol: "Kč" },
  { code: "DKK", name: "Danish krone", symbol: "kr" },
  { code: "HKD", name: "Hong Kong dollar", symbol: "HK$" },
  { code: "HUF", name: "Hungarian forint", symbol: "Ft" },
  { code: "IDR", name: "Indonesian rupiah", symbol: "Rp" },
  { code: "ILS", name: "Israeli shekel", symbol: "₪" },
  { code: "KRW", name: "South Korean won", symbol: "₩", decimals: 0 },
  { code: "MXN", name: "Mexican peso", symbol: "MX$" },
  { code: "MYR", name: "Malaysian ringgit", symbol: "RM" },
  { code: "NOK", name: "Norwegian krone", symbol: "kr" },
  { code: "NZD", name: "New Zealand dollar", symbol: "NZ$" },
  { code: "PHP", name: "Philippine peso", symbol: "₱" },
  { code: "RON", name: "Romanian leu", symbol: "lei" },
  { code: "SEK", name: "Swedish krona", symbol: "kr" },
  { code: "SGD", name: "Singapore dollar", symbol: "S$" },
  { code: "THB", name: "Thai baht", symbol: "฿" },
  { code: "ZAR", name: "South African rand", symbol: "R" },
];

export const COUNTRIES = [
  { code: "GB", name: "United Kingdom", currency: "GBP" },
  { code: "US", name: "United States", currency: "USD" },
  { code: "DE", name: "Germany", currency: "EUR" },
  { code: "TR", name: "Türkiye", currency: "TRY" },
];

type TaxSeed = { code: string; name: string; ratePercent: number; kind: TaxKind };

// Starting tax codes per country. Companies can edit or add their own.
export const DEFAULT_TAX_CODES: Record<string, TaxSeed[]> = {
  GB: [
    { code: "UK-STD", name: "VAT standard 20%", ratePercent: 20, kind: "STANDARD" },
    { code: "UK-RED", name: "VAT reduced 5%", ratePercent: 5, kind: "REDUCED" },
    { code: "UK-ZERO", name: "VAT zero rated", ratePercent: 0, kind: "ZERO" },
    { code: "UK-EXEMPT", name: "VAT exempt", ratePercent: 0, kind: "EXEMPT" },
    { code: "UK-RC", name: "VAT reverse charge", ratePercent: 20, kind: "REVERSE_CHARGE" },
  ],
  DE: [
    { code: "DE-STD", name: "USt 19%", ratePercent: 19, kind: "STANDARD" },
    { code: "DE-RED", name: "USt 7%", ratePercent: 7, kind: "REDUCED" },
    { code: "DE-ZERO", name: "Steuerfrei", ratePercent: 0, kind: "EXEMPT" },
    { code: "DE-RC", name: "Reverse Charge §13b", ratePercent: 19, kind: "REVERSE_CHARGE" },
  ],
  TR: [
    { code: "TR-STD", name: "KDV %20", ratePercent: 20, kind: "STANDARD" },
    { code: "TR-RED10", name: "KDV %10", ratePercent: 10, kind: "REDUCED" },
    { code: "TR-RED1", name: "KDV %1", ratePercent: 1, kind: "REDUCED" },
    { code: "TR-EXEMPT", name: "KDV istisna", ratePercent: 0, kind: "EXEMPT" },
  ],
  US: [
    { code: "US-NONE", name: "No sales tax", ratePercent: 0, kind: "EXEMPT" },
  ],
};
