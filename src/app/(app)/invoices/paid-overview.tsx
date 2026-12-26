import Link from "next/link";
import type { paidTotals } from "@/lib/invoices";
import { formatMoney } from "@/lib/po";
import { card, secondary } from "./ui";

const monthName = (m: number, style: "short" | "long") => new Date(Date.UTC(2000, m, 1)).toLocaleDateString("en-GB", { month: style, timeZone: "UTC" });
const count = (n: number) => `${n} invoice${n === 1 ? "" : "s"}`;

// Only for Finance: what was paid per year and per month. A click on a month shows its invoices in the list below.
export function PaidOverview({ totals, year, month, currency, tax }: { totals: Awaited<ReturnType<typeof paidTotals>>; year: number; month: number | null; currency: string; tax: string }) {
  const y = totals.find((t) => t.year === year) ?? { year, n: 0, net: 0, total: 0, missing: false, months: [] };
  const period = month === null ? String(year) : `${year}-${String(month + 1).padStart(2, "0")}`, title = month === null ? String(year) : `${monthName(month, "long")} ${year}`;
  return (
    <section className={`${card} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-slate-900">Paid per month and year</h2>
        <a href={`/invoices/export?list=paid&paid=${period}`} className={secondary}>Export Excel: {title}</a>
      </div>
      <nav aria-label="Year" className="flex flex-wrap gap-3">
        {totals.map((t) => (
          <Link key={t.year} href={`/invoices?show=done&paid=${t.year}`} aria-current={t.year === year ? "true" : undefined} className={`rounded-xl border px-4 py-2 hover:border-blue-300 ${t.year === year ? "border-blue-600 bg-blue-50" : "border-slate-200"}`}>
            <span className="block text-sm font-semibold text-slate-900">{t.year}</span><span className="block text-xl font-bold tabular-nums text-slate-900">{formatMoney(t.total, currency)}</span>
            <span className="block text-xs text-slate-500">{count(t.n)}, {formatMoney(t.net, currency)} without {tax}</span>
          </Link>
        ))}
      </nav>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 12 }, (_, m) => {
          const v = y.months[m], label = <><span className="block text-xs font-medium text-slate-500">{monthName(m, "short")} {year}</span><span className="block font-semibold tabular-nums">{v?.n ? formatMoney(v.total, currency) : "–"}</span><span className="block text-xs text-slate-500">{v?.n ? count(v.n) : "\u00a0"}</span></>;
          // A second click on the chosen month goes back to the whole year.
          return v?.n ? <Link key={m} href={`/invoices?show=done&paid=${m === month ? year : `${year}-${String(m + 1).padStart(2, "0")}`}`} aria-current={m === month ? "true" : undefined} className={`rounded-lg border px-3 py-2 text-slate-900 hover:border-blue-300 ${m === month ? "border-blue-600 bg-blue-50" : "border-slate-200"}`}>{label}</Link>
            : <div key={m} className="rounded-lg border border-slate-100 px-3 py-2 text-slate-400">{label}</div>;
        })}
      </div>
      <p className="text-sm text-slate-500">Totals with {tax}, by the day of payment. Credit notes are taken off. Other currencies are converted with the rate of that day. Click a month to see its invoices. Only Finance sees this.{y.missing && " Some invoices have no exchange rate and are not in the totals."}</p>
    </section>
  );
}
