// Days, clock times and figures of tickets. No database here, so the pages, the form in the browser and the emails count the same way.
import { isoDate } from "@/lib/dates";

export const DAY = 86_400_000;
export type Status = "OPEN" | "IN_PROGRESS" | "CLOSED";
export const TICKET_STATUS: Record<Status, string> = { OPEN: "Open", IN_PROGRESS: "In progress", CLOSED: "Closed" };
export const OTHER = "Other";

// The usual problems per standard department, as a start. The company admin changes them.
export const START_ISSUES: Record<string, string[]> = {
  IT: ["Computer", "Printer", "Password and access", "Software", "Phone", "Internet and network"],
  Facilities: ["Heating and cooling", "Light and electricity", "Water", "Cleaning", "Doors and keys", "Furniture"],
  "Human resources": ["Holidays and absence", "Salary", "Employment contract", "Training", "Certificate or letter"],
  Finance: ["Payment", "Invoice", "Expenses", "Tax and VAT"],
  Purchasing: ["New supplier", "Order or delivery", "Price or quote", "Wrong or damaged goods"],
  Legal: ["Contract question", "Data protection", "Dispute"],
  Logistics: ["Delivery", "Transport", "Packaging", "Stock"],
  Quality: ["Complaint", "Inspection", "Certificate"],
  Production: ["Machine", "Material", "Tools", "Safety"],
};

const ZONE_OF: Record<string, string> = {
  TR: "Europe/Istanbul", DE: "Europe/Berlin", GB: "Europe/London", US: "America/New_York", AT: "Europe/Vienna", CH: "Europe/Zurich", FR: "Europe/Paris", IT: "Europe/Rome", ES: "Europe/Madrid", PT: "Europe/Lisbon",
  NL: "Europe/Amsterdam", BE: "Europe/Brussels", DK: "Europe/Copenhagen", SE: "Europe/Stockholm", NO: "Europe/Oslo", FI: "Europe/Helsinki", PL: "Europe/Warsaw", CZ: "Europe/Prague", HU: "Europe/Budapest", RO: "Europe/Bucharest",
  BG: "Europe/Sofia", GR: "Europe/Athens", IE: "Europe/Dublin", AE: "Asia/Dubai", IN: "Asia/Kolkata", CN: "Asia/Shanghai",
};
export const TIME_ZONES = [...new Set([...Object.values(ZONE_OF), "America/Chicago", "America/Denver", "America/Los_Angeles", "UTC"])].sort();
export const zoneFor = (country: string) => ZONE_OF[country] ?? "UTC";
export const zoneName = (z: string) => z.replace(/^.*\//, "").replace(/_/g, " ");

// ---- Clock times. A "day" is midnight UTC of the calendar day, like the dates in the database. ----

export function local(d: Date, zone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, Number(x.value)]));
  return { day: new Date(Date.UTC(p.year, p.month - 1, p.day)), minutes: p.hour * 60 + p.minute };
}
export const dayOf = (d: Date, zone: string) => local(d, zone).day;
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
// The morning emails go out at the chosen time, or up to 4 hours later when the server was off. Not in the evening.
export const mayStart = (minutes: number, at: number) => minutes >= at && minutes < at + 240;
// The moment a day begins there. Asked twice, because the clock may change between the first guess and the answer.
export function startOf(day: Date, zone: string) {
  const ahead = (t: number) => { const l = local(new Date(t), zone); return l.day.getTime() + l.minutes * 60_000 - t; };
  const guess = day.getTime() - ahead(day.getTime());
  return new Date(day.getTime() - ahead(guess));
}
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
export const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY);
export const isWeekend = (d: Date) => [0, 6].includes(d.getUTCDay());
// n working days later. 0 days on a weekend becomes the next working day.
export function workingDays(from: Date, n: number, weekends: boolean) {
  if (weekends) return addDays(from, n);
  let d = from;
  for (let left = n; left > 0;) { d = addDays(d, 1); if (!isWeekend(d)) left--; }
  while (isWeekend(d)) d = addDays(d, 1);
  return d;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const tickets = (n: number) => plural(n, "ticket");
export const daysText = (n: number) => plural(n, "day");
// How long something took: 20 minutes, 5 hours, 4 days, 2.5 days.
export function duration(ms: number) {
  const min = Math.round(ms / 60_000);
  if (min < 60) return min < 1 ? "1 minute" : plural(min, "minute");
  if (Math.round(min / 60) < 24) return plural(Math.round(min / 60), "hour");
  return plural(Math.round((ms / DAY) * 10) / 10, "day");
}

// ---- The report ----

export type Period = { key: string; from: Date; to: Date }; // days, "to" is the first day after it
const monday = (day: Date) => addDays(day, -((day.getUTCDay() + 6) % 7));
const month = (y: number, m: number) => new Date(Date.UTC(y, m, 1));
export function periodAt(by: "week" | "month", day: Date, shift = 0): Period {
  const from = by === "week" ? addDays(monday(day), 7 * shift) : month(day.getUTCFullYear(), day.getUTCMonth() + shift);
  return { key: isoDate(from), from, to: by === "week" ? addDays(from, 7) : month(from.getUTCFullYear(), from.getUTCMonth() + 1) };
}
const show = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
export const monthName = (d: Date) => show(d, { month: "long", year: "numeric" });
export const shortDay = (d: Date) => show(d, { day: "numeric", month: "short" });
export function periodName(by: "week" | "month", p: Period) {
  if (by === "month") return monthName(p.from);
  const last = addDays(p.to, -1), sameMonth = p.from.getUTCMonth() === last.getUTCMonth(), sameYear = p.from.getUTCFullYear() === last.getUTCFullYear();
  return `${show(p.from, { day: "numeric", ...(sameMonth ? {} : { month: "short" }), ...(sameYear ? {} : { year: "numeric" }) })} to ${show(last, { day: "numeric", month: "short", year: "numeric" })}`;
}

export type Timed = { openedAt: Date; startedAt: Date | null; closedAt: Date | null; neededBy: Date };
export const tookMs = (t: Timed) => t.closedAt!.getTime() - t.openedAt.getTime();
export const average = (list: Timed[]) => (list.length ? list.reduce((a, t) => a + tookMs(t), 0) / list.length : null);

// Closed on or before the day it was needed.
export const onTime = (t: Timed, zone: string) => dayOf(t.closedAt!, zone) <= t.neededBy;

// What happened in a period, and what was waiting at its end (or now, when it is still running).
export function figures<T extends Timed>(all: T[], p: { from: Date; to: Date }, zone: string, now = new Date()) {
  const start = startOf(p.from, zone), stop = startOf(p.to, zone), running = now < stop, end = running ? now : stop;
  const lastDay = running ? dayOf(now, zone) : addDays(p.to, -1);
  const opened = all.filter((t) => t.openedAt >= start && t.openedAt < stop), closed = all.filter((t) => t.closedAt && t.closedAt >= start && t.closedAt < stop);
  const waiting = all.filter((t) => t.openedAt <= end && (!t.closedAt || t.closedAt >= end));
  const started = waiting.filter((t) => t.startedAt && t.startedAt <= end);
  return { opened, closed, open: waiting.length - started.length, inProgress: started.length, waiting, late: waiting.filter((t) => t.neededBy < lastDay).length, average: average(closed), onTime: closed.filter((t) => onTime(t, zone)).length, running, future: start > now };
}
