// The rules of expenses that need no database. Used by the pages, the browser and the server.

export const PAID_WITH = [
  { key: "OWN", label: "My own money", short: "Own money" },
  { key: "CARD", label: "Company card", short: "Company card" },
  { key: "COMPANY", label: "Paid by the company", short: "Paid by the company" },
] as const;
export type PaidWith = (typeof PAID_WITH)[number]["key"];

export const LIMIT_PER = [
  { key: "EXPENSE", label: "per receipt" },
  { key: "NIGHT", label: "per night" },
  { key: "DAY", label: "per day" },
  { key: "PERSON", label: "per person" },
] as const;
export type LimitPer = (typeof LIMIT_PER)[number]["key"];

export const CLAIM_STATUS = {
  DRAFT: "Not sent", IN_APPROVAL: "Waiting for approval", REJECTED: "Rejected", APPROVED: "Approved, to be paid", PAID: "Paid",
} as const;
export const TRIP_STATUS = {
  DRAFT: "Plan", IN_APPROVAL: "Waiting for approval", REJECTED: "Rejected", APPROVED: "Approved", CANCELLED: "Cancelled",
} as const;

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const DISTANCE_UNITS = { km: "km", mile: "miles" } as const;
export const unitLabel = (u: string | null | undefined) => (u === "mile" ? "miles" : "km");

export const cents = (v: number) => Math.round((v + Math.sign(v) * 1e-9) * 100) / 100;
export const sum = (list: number[]) => cents(list.reduce((a, b) => a + b, 0));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
export const fullDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export type VatLine = { rate: number; amount: number; taxCodeId: string | null };
export function readVat(v: unknown): VatLine[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const rate = Number(x?.rate), amount = Number(x?.amount);
    return Number.isFinite(rate) && Number.isFinite(amount) ? [{ rate, amount, taxCodeId: typeof x.taxCodeId === "string" ? x.taxCodeId : null }] : [];
  });
}

// ---------- Payment date ----------

export type PayPolicy = { payMode: "MONTHLY" | "WEEKLY" | "DAYS"; payDay: number; payCutoff: number; payWeekday: number; payAfterDays: number };
const DAY = 86_400_000;
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const dayOf = (d: Date) => utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
// Day n of a month; 31 means the last day of any month.
const monthDay = (y: number, m: number, n: number) => utc(y, m, Math.min(n, utc(y, m + 1, 0).getUTCDate()));
const plus = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

// When a claim approved on this day is paid. `by` is the last day of approval for that payment, `next` the payment after it.
export function paymentPlan(p: PayPolicy, approvedOn: Date): { pay: Date; by: Date | null; next: Date | null } {
  const day = dayOf(approvedOn);
  if (p.payMode === "DAYS") return { pay: plus(day, p.payAfterDays), by: null, next: null };
  if (p.payMode === "WEEKLY") {
    const now = day.getUTCDay() || 7, ahead = (p.payWeekday - now + 7) % 7 || 7;
    const pay = plus(day, ahead);
    return { pay, by: plus(pay, -1), next: plus(pay, 7) };
  }
  const run = (add: number) => {
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + add, by = monthDay(y, m, p.payCutoff), same = monthDay(y, m, p.payDay);
    return { by, pay: same >= by ? same : monthDay(y, m + 1, p.payDay) };
  };
  const i = day <= run(0).by ? 0 : 1;
  return { ...run(i), next: run(i + 1).pay };
}

export function policyText(p: PayPolicy) {
  if (p.payMode === "DAYS") return `Claims are paid ${plural(p.payAfterDays, "day")} after the approval.`;
  if (p.payMode === "WEEKLY") return `Claims are paid every ${WEEKDAYS[p.payWeekday - 1]}. A claim approved on the day before is still included.`;
  const day = (n: number) => (n >= 31 ? "the last day" : `day ${n}`);
  return `Claims approved by ${day(p.payCutoff)} of the month are paid on ${day(p.payDay)}${p.payDay < p.payCutoff ? " of the next month" : ""}.`;
}

// "You get €436.52 on 31 December if approved by 25 December. After that, on 31 January."
// name: the employee, when somebody else reads it.
export function waitingText(p: PayPolicy, amount: string, today: Date, name?: string) {
  const who = name ? `${name} gets` : "You get";
  const { pay, by, next } = paymentPlan(p, today);
  return by && next
    ? `${who} ${amount} on ${longDate(pay)} if approved by ${longDate(by)}. After that, on ${longDate(next)}.`
    : `${who} ${amount} ${plural(p.payAfterDays, "day")} after the approval, on ${longDate(pay)} if it is approved today.`;
}

// ---------- Booking lines for the accounts ----------

export type BookingLine = { taxCodeId: string | null; rate: number; net: number; vat: number; gross: number };

// Splits an expense into one line per VAT rate in company currency. The lines always add up to the total.
// A part without VAT, such as a city tax on a hotel bill, gets its own line.
export function bookingLines(total: number, factor: number, vat: VatLine[]): BookingLine[] {
  const out: BookingLine[] = vat.filter((v) => v.amount !== 0).map((v) => {
    const amount = cents(v.amount * factor), net = v.rate > 0 ? cents(amount / (v.rate / 100)) : 0;
    return { taxCodeId: v.taxCodeId, rate: v.rate, net, vat: amount, gross: cents(net + amount) };
  });
  const rest = cents(total - sum(out.map((l) => l.gross)));
  const last = out[out.length - 1];
  if (!last || rest > Math.max(0.05, total * 0.005)) out.push({ taxCodeId: null, rate: 0, net: rest, vat: 0, gross: rest });
  else if (rest) Object.assign(last, { net: cents(last.net + rest), gross: cents(last.gross + rest) });
  return out;
}
