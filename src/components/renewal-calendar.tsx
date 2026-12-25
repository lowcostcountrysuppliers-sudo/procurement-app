import { formatDate } from "@/lib/dates";
import Link from "next/link";
import type { RenewalItem } from "@/lib/renewals";

const DAY = 86_400_000;
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const same = (a: Date, b: Date) => a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

// A week of renewal dates (Mon–Fri; weekend dates are shown on Friday).
export function RenewalCalendar({ items, monday, prevHref, nextHref, allHref, nextRenewal }: { items: RenewalItem[]; monday: Date; prevHref?: string; nextHref?: string; allHref?: string; nextRenewal?: RenewalItem }) {
  const days = [0, 1, 2, 3, 4].map((i) => new Date(monday.getTime() + i * DAY));
  const sat = new Date(monday.getTime() + 5 * DAY), sun = new Date(monday.getTime() + 6 * DAY);
  const on = (d: Date, i: number) => items.filter((x) => same(x.keyDate, d) || (i === 4 && (same(x.keyDate, sat) || same(x.keyDate, sun))));
  const today = new Date();
  const range = `${days[0].toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${days[4].toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  const empty = days.every((d, i) => !on(d, i).length);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900"><span className="text-indigo-600">▦</span> Renewal calendar <span className="text-sm font-normal text-slate-500">{range}</span></h2>
        <div className="flex items-center gap-3 text-sm">
          {prevHref && <Link href={prevHref} className="rounded-lg border border-slate-200 px-2 py-1 hover:bg-slate-50" aria-label="Previous week">‹</Link>}
          {nextHref && <Link href={nextHref} className="rounded-lg border border-slate-200 px-2 py-1 hover:bg-slate-50" aria-label="Next week">›</Link>}
          {allHref && <Link href={allHref} className="text-xs font-medium text-orange-600 hover:underline">See all renewing contracts</Link>}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-5">
        {days.map((d, i) => {
          const list = on(d, i);
          const isToday = same(d, today);
          return (
            <div key={i}>
              <p className={`text-xs font-medium uppercase ${isToday ? "text-indigo-600" : "text-indigo-500/80"}`}>{DOW[i]}</p>
              <p className={`text-3xl font-light ${isToday ? "text-indigo-700" : "text-slate-900"}`}>{String(d.getUTCDate()).padStart(2, "0")}</p>
              <div className="mt-2 min-h-32 space-y-2 rounded-xl bg-slate-50 p-2">
                {list.map((x) => (
                  <Link key={x.id} href={`/contracts/${x.id}/renewal`} className="flex items-stretch gap-2 rounded-lg bg-white p-2 shadow-sm ring-1 ring-slate-100 hover:ring-indigo-200">
                    <span className={`w-1 shrink-0 rounded-full ${x.badge.bar}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-slate-900">{x.supplier}</span>
                      <span className="block truncate text-[11px] text-slate-500">{x.name}</span>
                      <span className="mt-0.5 block text-[10px] uppercase tracking-wide text-slate-400">◷ {x.keyKind === "notice" ? "cancel by" : "ends"} {x.daysToKey <= 0 ? "today" : `in ${x.daysToKey} day${x.daysToKey > 1 ? "s" : ""}`}</span>
                      <span className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ${x.badge.cls}`}>{x.badge.label}</span>
                    </span>
                  </Link>
                ))}
                {!list.length && <p className="rounded-lg bg-slate-100 px-2 py-1.5 text-[11px] text-slate-400">No contracts renewing</p>}
              </div>
            </div>
          );
        })}
      </div>
      {empty && nextRenewal && <p className="mt-3 text-xs text-slate-500">Nothing this week. Next: <Link href={`/contracts/${nextRenewal.id}/renewal`} className="text-indigo-700 hover:underline">{nextRenewal.supplier} · {nextRenewal.name}</Link>, {nextRenewal.keyKind === "notice" ? "cancel by" : "ends"} {formatDate(nextRenewal.keyDate)}.</p>}
    </section>
  );
}

export const AT_RISK_NOTE = "At risk: the last day to cancel (or the end date) is within 30 days and no renewal decision is recorded yet.";

// Contracts that need a decision soon.
export function AtRiskList({ items, max = 5 }: { items: RenewalItem[]; max?: number }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="mb-3 flex items-center gap-2 font-semibold text-slate-900"><span className="text-indigo-600">▲</span> Contracts at risk</h2>
      <div className="space-y-2">
        {items.slice(0, max).map((x) => (
          <Link key={x.id} href={`/contracts/${x.id}/renewal`} className="flex items-center gap-3 rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-100 hover:ring-orange-200">
            <span className={`h-9 w-1 rounded-full ${x.badge.bar}`} />
            <span className="min-w-0 flex-1"><span className="block truncate font-medium text-slate-900">{x.supplier}</span><span className="block truncate text-xs text-slate-500">{x.name}</span><span className="block text-[11px] uppercase tracking-wide text-slate-400">◷ {x.keyKind === "notice" ? "cancel by" : "ends"} {x.daysToKey <= 0 ? "today" : `in ${x.daysToKey} days`}</span></span>
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${x.badge.cls}`}>{x.badge.label}</span>
          </Link>
        ))}
        {!items.length && <p className="rounded-xl bg-green-50 px-3 py-3 text-sm text-green-700">✓ No contracts at risk. Every decision due in the next 30 days is made.</p>}
      </div>
    </section>
  );
}

// Donut chart of values by group (top 3 + all other).
export function CategoryDonut({ data, title = "Top contract categories" }: { data: { label: string; value: number }[]; title?: string }) {
  const sorted = [...data].sort((a, b) => b.value - a.value);
  const top = sorted.slice(0, 3);
  const other = sorted.slice(3).reduce((s, x) => s + x.value, 0);
  const parts = [...top, ...(other > 0 ? [{ label: "All other", value: other }] : [])];
  const total = parts.reduce((s, x) => s + x.value, 0);
  const colors = ["#1e1b4b", "#4f46e5", "#312e81", "#818cf8"];
  let acc = 0;
  const stops = parts.map((p, i) => { const a = (acc / total) * 360; acc += p.value; return `${colors[i]} ${a}deg ${(acc / total) * 360}deg`; }).join(", ");
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="mb-3 text-xs font-medium text-slate-700">{title}</p>
      {total > 0 ? (
        <>
          <div className="mx-auto h-32 w-32 rounded-full" style={{ background: `conic-gradient(${stops})` }} role="img" aria-label={parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")} />
          <ul className="mt-3 space-y-1 text-[11px] text-slate-600">
            {parts.map((p, i) => <li key={p.label} className="flex items-center gap-1.5 truncate"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colors[i] }} />{p.label} {Math.round((p.value / total) * 100)}%</li>)}
          </ul>
        </>
      ) : <p className="text-sm text-slate-500">No active contract values yet.</p>}
    </section>
  );
}
