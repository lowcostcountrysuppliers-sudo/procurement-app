import Papa from "papaparse";
import { getCurrentUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { SUPPLIER_STATUSES } from "@/lib/suppliers";
import type { Prisma } from "@/generated/prisma/client";

// Cells starting with = + - @ are prefixed so Excel does not run them as formulas.
const safe = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
};

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !hasPermission(user, "supplier.read")) return new Response("Not allowed", { status: 403 });
  const p = new URL(req.url).searchParams;
  const q = p.get("q") ?? "", status = p.get("status") ?? "", country = p.get("country") ?? "";

  const where: Prisma.SupplierWhereInput = { tenantId: user.tenantId };
  if (q) where.OR = ["name", "tradingName", "number", "vatNumber", "email", "category"].map((f) => ({ [f]: { contains: q, mode: "insensitive" } }));
  if ((SUPPLIER_STATUSES as readonly string[]).includes(status)) where.status = status as (typeof SUPPLIER_STATUSES)[number];
  else where.status = { not: "ARCHIVED" };
  if (country) where.countryCode = country;

  const rows = await db.supplier.findMany({ where, orderBy: { name: "asc" }, include: { paymentTerm: true, contacts: { where: { isPrimary: true }, take: 1 } } });
  const csv = Papa.unparse(
    rows.map((s) => ({
      Number: s.number, Name: s.name, "Trading name": s.tradingName, Status: s.status, Category: s.category,
      "VAT number": s.vatNumber, "Company reg. no.": s.companyRegNo, Address: [s.addressLine1, s.addressLine2].filter(Boolean).join(", "),
      City: s.city, "Postal code": s.postalCode, Country: s.countryCode, Currency: s.currencyCode,
      "Payment terms": s.paymentTerm?.code, Incoterm: s.incoterm, "Incoterm place": s.incotermPlace,
      Email: s.email, Phone: s.phone, Website: s.website, "Bank name": s.bankName, IBAN: s.iban, SWIFT: s.swiftBic,
      "Contact name": s.contacts[0]?.name, "Contact email": s.contacts[0]?.email, "Contact phone": s.contacts[0]?.phone,
    })).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safe(v)]))),
  );
  const date = new Date().toISOString().slice(0, 10);
  return new Response("\uFEFF" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="suppliers-${date}.csv"` },
  });
}
