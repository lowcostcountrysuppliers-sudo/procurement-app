import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

export const INCOTERMS = ["EXW", "FCA", "CPT", "CIP", "DAP", "DPU", "DDP", "FAS", "FOB", "CFR", "CIF"] as const;
export const SUPPLIER_STATUSES = ["ACTIVE", "DRAFT", "BLOCKED", "ARCHIVED"] as const;
export const STATUS_STYLE: Record<string, string> = {
  ACTIVE: "bg-green-50 text-green-700",
  DRAFT: "bg-slate-100 text-slate-600",
  BLOCKED: "bg-red-50 text-red-700",
  ARCHIVED: "bg-slate-100 text-slate-500",
};

// Every ISO country, named in English, for supplier addresses.
const ISO = "AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW".split(" ");
const names = new Intl.DisplayNames(["en"], { type: "region" });
export const ALL_COUNTRIES = ISO.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
  a.name.localeCompare(b.name),
);

const DEFAULT_TERMS = [
  { code: "IMMEDIATE", name: "Immediate payment", days: 0 },
  { code: "NET15", name: "Net 15 days", days: 15 },
  { code: "NET30", name: "Net 30 days", days: 30 },
  { code: "NET45", name: "Net 45 days", days: 45 },
  { code: "NET60", name: "Net 60 days", days: 60 },
  { code: "NET90", name: "Net 90 days", days: 90 },
];

// Workspaces created before payment terms existed get the defaults the first time they need them.
export async function getPaymentTerms(tenantId: string) {
  const existing = await db.paymentTerm.findMany({ where: { tenantId, isActive: true }, orderBy: { days: "asc" } });
  if (existing.length) return existing;
  await db.paymentTerm.createMany({ data: DEFAULT_TERMS.map((t) => ({ ...t, tenantId })), skipDuplicates: true });
  return db.paymentTerm.findMany({ where: { tenantId, isActive: true }, orderBy: { days: "asc" } });
}

// Payment terms and categories for a form: the active ones plus any inactive one already chosen.
export async function getPaymentTermOptions(tenantId: string, keepId?: string | null) {
  await getPaymentTerms(tenantId);
  return db.paymentTerm.findMany({
    where: { tenantId, OR: [{ isActive: true }, ...(keepId ? [{ id: keepId }] : [])] },
    orderBy: { days: "asc" },
  });
}

export async function getCategoryOptions(tenantId: string, keepId?: string | null) {
  return db.category.findMany({
    where: { tenantId, OR: [{ isActive: true }, ...(keepId ? [{ id: keepId }] : [])] },
    orderBy: { code: "asc" },
  });
}

export const REGIONS = ["Western Europe", "Eastern Europe", "Türkiye", "Asia", "North America", "Other"] as const;
export type Region = (typeof REGIONS)[number];
const REGION_COUNTRIES: Record<Exclude<Region, "Other">, string> = {
  "Western Europe": "AD AT BE CH CY DE DK ES FI FR GB GR IE IS IT LI LU MC MT NL NO PT SE SM VA",
  "Eastern Europe": "AL BA BG BY CZ EE HR HU LT LV MD ME MK PL RO RS RU SI SK UA XK",
  "Türkiye": "TR",
  Asia: "AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TW UZ VN YE",
  "North America": "CA MX US",
};
const COUNTRY_REGION = new Map<string, Region>(
  Object.entries(REGION_COUNTRIES).flatMap(([region, codes]) => codes.split(" ").map((c) => [c, region as Region])),
);
export const regionOf = (countryCode: string | null | undefined): Region =>
  (countryCode && COUNTRY_REGION.get(countryCode)) || "Other";
export const countriesInRegion = (region: Region) =>
  region === "Other" ? ISO.filter((c) => !COUNTRY_REGION.has(c)) : REGION_COUNTRIES[region].split(" ");

export async function nextSupplierNumbers(tenantId: string, count: number) {
  const last = await db.supplier.findFirst({ where: { tenantId }, orderBy: { number: "desc" }, select: { number: true } });
  const start = last ? Number(last.number.replace(/\D/g, "")) + 1 : 1;
  return Array.from({ length: count }, (_, i) => `SUP-${String(start + i).padStart(5, "0")}`);
}

const opt = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Supplier name is required").max(200),
  tradingName: opt(),
  status: z.enum(SUPPLIER_STATUSES).default("ACTIVE"),
  erpNumber: opt(50),
  categoryId: opt(40),
  termsTemplateId: opt(40),
  vatNumber: opt(50),
  companyRegNo: opt(50),
  website: opt(),
  email: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || z.email().safeParse(v).success, "Email address is not valid")
    .transform((v) => (v === "" ? null : v.toLowerCase()))
    .nullable()
    .optional(),
  phone: opt(50),
  addressLine1: opt(),
  addressLine2: opt(),
  city: opt(100),
  postalCode: opt(20),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || ISO.includes(v), "Country must be a 2-letter ISO code, e.g. DE")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  currencyCode: opt(3),
  paymentTermId: opt(40),
  incoterm: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || (INCOTERMS as readonly string[]).includes(v), "Incoterm must be an Incoterms 2020 code")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  incotermPlace: opt(100),
  bankName: opt(100),
  iban: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, "").toUpperCase())
    .refine((v) => v === "" || /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v), "IBAN is not valid")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  swiftBic: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || /^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(v), "SWIFT/BIC must be 8 or 11 characters")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  bankAccountNo: opt(50),
  notes: opt(2000),
});

export type SupplierInput = z.infer<typeof supplierSchema>;

export type SupplierFilters = { q?: string; status?: string; country?: string; region?: string; category?: string };

// One filter used by the supplier list, the dashboard links and the CSV export.
export function supplierWhere(tenantId: string, f: SupplierFilters): Prisma.SupplierWhereInput {
  const where: Prisma.SupplierWhereInput = { tenantId };
  const and: Prisma.SupplierWhereInput[] = [];
  if (f.q) {
    const contains = { contains: f.q, mode: "insensitive" as const };
    and.push({
      OR: [
        { name: contains }, { tradingName: contains }, { number: contains }, { erpNumber: contains },
        { vatNumber: contains }, { email: contains }, { category: { name: contains } }, { category: { code: contains } },
      ],
    });
  }
  where.status = (SUPPLIER_STATUSES as readonly string[]).includes(f.status ?? "")
    ? (f.status as (typeof SUPPLIER_STATUSES)[number])
    : { not: "ARCHIVED" };
  if (f.country) and.push({ countryCode: f.country });
  if ((REGIONS as readonly string[]).includes(f.region ?? "")) {
    const codes = countriesInRegion(f.region as Region);
    and.push(f.region === "Other" ? { OR: [{ countryCode: null }, { countryCode: { in: codes } }] } : { countryCode: { in: codes } });
  }
  if (f.category === "none") and.push({ categoryId: null });
  else if (f.category) and.push({ categoryId: f.category });
  if (and.length) where.AND = and;
  return where;
}
