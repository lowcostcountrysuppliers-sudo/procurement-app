import "server-only";
import { db } from "@/lib/db";
import { CURRENCIES } from "@/lib/reference-data";
import { usesSalesTax } from "@/lib/tax";
import { fullDate, readVat } from "@/lib/expense-rules";
import type { Expense, ExpenseSettings } from "@/generated/prisma/client";
import type { ExpenseValue } from "./expense-form";

// Everything the form of one expense needs to choose from.
export async function formChoices(userId: string, companyId: string, settings: ExpenseSettings, keep: { typeId?: string | null; tripId?: string | null } = {}) {
  const [{ countryCode }, types, taxCodes, costCentres, trips] = await Promise.all([
    db.company.findUniqueOrThrow({ where: { id: companyId }, select: { countryCode: true } }),
    db.expenseType.findMany({ where: { companyId, OR: [{ isActive: true }, { id: keep.typeId ?? "" }] }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    // Reverse charge and exempt codes are not for receipts.
    db.taxCode.findMany({ where: { companyId, isActive: true, ratePercent: { gt: 0 }, kind: { in: ["STANDARD", "REDUCED"] } }, orderBy: { ratePercent: "desc" } }),
    db.costCentre.findMany({ where: { companyId, isActive: true }, orderBy: { code: "asc" } }),
    db.expenseTrip.findMany({ where: { userId, companyId, OR: [{ status: { notIn: ["CANCELLED", "REJECTED"] } }, { id: keep.tripId ?? "" }] }, orderBy: { startsOn: "desc" }, take: 30 }),
  ]);
  return {
    types: types.map((t) => ({ id: t.id, name: t.name, limit: t.limitAmount === null ? null : Number(t.limitAmount), per: t.limitPer, guests: t.needsGuests, car: t.isDistance })),
    // USA: sales tax cannot be claimed back, so it stays part of the cost and nobody types it.
    taxCodes: usesSalesTax(countryCode) ? null : taxCodes.map((t) => ({ id: t.id, label: t.name.includes(String(Number(t.ratePercent))) ? t.name : `${t.name} ${Number(t.ratePercent)}%`, rate: Number(t.ratePercent) })),
    costCentres: costCentres.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })),
    trips: trips.map((t) => ({ value: t.id, label: `${t.title}, ${fullDate(t.startsOn)}` })),
    currencies: CURRENCIES.map((c) => ({ value: c.code, label: c.name })),
    cards: settings.companyCards, rate: Number(settings.distanceRate), unit: settings.distanceUnit,
  };
}

const n = (v: unknown) => (v === null || v === undefined || Number(v) === 0 ? "" : String(Number(v)));
export const toValue = (e: Expense): ExpenseValue => ({
  id: e.id, typeId: e.typeId ?? "", merchant: e.merchant ?? "", amount: n(e.amount), currencyCode: e.currencyCode, spentOn: e.spentOn?.toISOString().slice(0, 10) ?? "",
  vat: readVat(e.vat).map((v) => ({ code: v.taxCodeId ?? `r:${v.rate}`, amount: String(v.amount) })), paidWith: e.paidWith, units: String(e.units), guests: e.guests ?? "", reason: e.reason ?? "", note: e.note ?? "",
  privateAmount: n(e.privateAmount), costCentreId: e.costCentreId ?? "", projectNo: e.projectNo ?? "", tripId: e.tripId ?? "", distance: n(e.distance), fromPlace: e.fromPlace ?? "", toPlace: e.toPlace ?? "", unsure: e.unsure,
});
export const emptyValue = (currencyCode: string, more: Partial<ExpenseValue>): ExpenseValue => ({
  typeId: "", merchant: "", amount: "", currencyCode, spentOn: new Date().toISOString().slice(0, 10), vat: [], paidWith: "OWN", units: "1", guests: "", reason: "", note: "", privateAmount: "", costCentreId: "", projectNo: "", tripId: "", distance: "", fromPlace: "", toPlace: "", unsure: [], ...more,
});
