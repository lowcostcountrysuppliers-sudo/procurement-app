export const today = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())); };

// Same day n months later, or the last day of that month (31 Jan + 1 month = 28 Feb).
export function addMonths(d: Date, n: number) {
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)));
}

// Every date people read is day, month, year: 25 Dec 2026. Form values, file names and the database use 2026-12-25.
export const formatDate = (d: Date | null | undefined) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
// 25 Dec 2026, 14:05 UTC
export const formatMoment = (d: Date) => `${formatDate(d)}, ${d.toISOString().slice(11, 16)} UTC`;
export const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");

// 2026-12-25 becomes 25/12/2026.
export const showIso = (iso: string) => iso.split("-").reverse().join("/");
// What someone typed or pasted as a date, as 2026-12-25, or "" when it is not one. A short year (26) only counts when they are done typing.
export function readTyped(text: string, done = false) {
  const t = text.trim(), iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/), m = iso ? [t, iso[3], iso[2], iso[1]] : t.match(/^(\d{1,2})[./\- ]+(\d{1,2})[./\- ]+(\d{4}|\d{2})$/) ?? t.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!m || (m[3].length === 2 && !done)) return "";
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1])));
  return y >= 1900 && y <= 2200 && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[1]) ? isoDate(d) : "";
}
