import Link from "next/link";
import { FILTER_KEYS, filterQuery, type Spend, type SpendFilter, type applyFilter } from "@/lib/spend";
import { ALL_COUNTRIES, REGIONS } from "@/lib/suppliers";
import { FilterForm } from "./filter-form";

export { Notice } from "../evaluations/ui";
export const card = "rounded-2xl border border-slate-200 bg-white p-5";
export const primary = "inline-flex items-center whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800";
export const secondary = "inline-flex items-center whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

export const money = (v: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(Math.round(v) || 0);
// Large numbers are shortened (€34.3M); the exact number is in the hint.
export const short = (v: number, currency: string) => (Math.abs(v) < 1e6 ? money(v, currency) : new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v));
export const price = (v: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 10 ? 4 : 2 }).format(v);
export const percent = (v: number, of: number) => (of > 0 ? (v > 0 && v / of < 0.005 ? "<1%" : `${Math.round((v / of) * 100)}%`) : "–");

export function change(now: number, before: number) {
  if (before <= 0) return null;
  const p = Math.round((now / before - 1) * 100);
  return p === 0 ? "the same as" : `${Math.abs(p)}% ${p > 0 ? "more" : "less"} than`;
}

const TABS = [
  { key: "overview", href: "/spend", label: "Overview" },
  { key: "analysis", href: "/spend/analysis", label: "Analysis" },
  { key: "items", href: "/spend/items", label: "Items and prices" },
  { key: "opportunities", href: "/spend/opportunities", label: "Opportunities" },
  { key: "savings", href: "/spend/savings", label: "Savings", all: true },
  { key: "kpis", href: "/spend/kpis", label: "KPIs", all: true },
  { key: "sort", href: "/spend/sort", label: "To sort" },
  { key: "uploads", href: "/spend/upload", label: "Uploads", manage: true },
];

// full = false: managers and directors see only Savings and KPIs.
export function SpendHeader({ full = true, active, manage, filter = {}, toSort, intro, s, path, keep = {}, children }: { s?: Spend; path?: string; keep?: Record<string, string>; full?: boolean; active: string; manage: boolean; filter?: SpendFilter; toSort?: number; intro: string; children?: React.ReactNode }) {
  const year = filterQuery({ year: filter.year, in: filter.in }), inOnly = filterQuery({ in: filter.in });
  const to = (code: string) => { const q = new URLSearchParams(filterQuery(filter, { in: code === s!.ownCurrency ? undefined : code })); for (const [k, v] of Object.entries(keep)) if (v) q.set(k, v); return `${path}${q.size ? `?${q}` : ""}`; };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Spend analysis</h1><p className="text-sm text-slate-600">{intro}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {s && path && (
            <div role="group" aria-label="Show in currency" className="flex rounded-lg bg-slate-200/70 p-1">
              {s.switches.map((code) => <Link key={code} href={to(code)} aria-current={code === s.currency ? "true" : undefined} title={`Show everything in ${code}`} className={`rounded-md px-3 py-1 text-sm ${code === s.currency ? "bg-white font-semibold text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>{code}</Link>)}
            </div>
          )}
          {children}
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
        {TABS.filter((t) => (full ? manage || !t.manage : t.all)).map((t) => (
          <Link key={t.key} href={`${t.href}${["overview", "analysis", "items", "opportunities"].includes(t.key) ? year : inOnly}`} aria-current={t.key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${t.key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
            {t.label}{t.key === "sort" && toSort ? <span className="ml-2 rounded-full bg-amber-500 px-1.5 text-xs text-white">{toSort}</span> : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}

// Suppliers with purchases that have no category, over all years.
export const unsortedCount = (s: Spend) => new Set(s.lines.filter((l) => !l.categoryId).map((l) => l.supplierId)).size;

export function Filters({ s, r, f, path, search, buyers, keep = {}, oneYear }: { oneYear?: boolean; keep?: Record<string, string>; s: Spend; r: ReturnType<typeof applyFilter>; f: SpendFilter; path: string; search?: boolean; buyers?: Map<string, string> }) {
  const used = new Set(s.lines.map((l) => l.supplierId)), cats = new Set(s.lines.map((l) => l.categoryId));
  const ccs = [...new Set(s.lines.map((l) => l.costCentre).filter((x): x is string => !!x))].sort();
  const first = (label: string) => ({ value: "", label });
  const selects = [
    { name: "year", label: "Year", value: r.all ? "all" : String(r.year), options: [...(r.years.length ? r.years : [r.year]).map((y) => ({ value: String(y), label: String(y) })), ...(oneYear ? [] : [{ value: "all", label: "All years" }])] },
    { name: "kind", label: "Direct or indirect", value: f.kind ?? "", options: [first("Direct and indirect"), { value: "DIRECT", label: "Direct" }, { value: "INDIRECT", label: "Indirect" }] },
    { name: "category", label: "Category", value: f.category ?? "", options: [first("All categories"), ...s.categories.filter((c) => cats.has(c.id)).map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })), ...(cats.has(null) ? [{ value: "none", label: "Not sorted yet" }] : [])] },
    { name: "supplier", label: "Supplier", value: f.supplier ?? "", options: [first("All suppliers"), ...(f.supplier?.includes(",") ? [{ value: f.supplier, label: "Selected suppliers" }] : []), ...s.suppliers.filter((x) => used.has(x.id)).sort((a, b) => a.name.localeCompare(b.name)).map((x) => ({ value: x.id, label: x.name }))] },
    ...(ccs.length ? [{ name: "cc", label: "Cost centre", value: f.cc ?? "", options: [first("All cost centres"), ...ccs.map((c) => ({ value: c, label: c })), { value: "none", label: "No cost centre" }] }] : []),
    ...(buyers?.size ? [{ name: "buyer", label: "Buyer", value: f.buyer ?? "", options: [first("All buyers"), ...[...buyers].map(([value, label]) => ({ value, label })), { value: "none", label: "No buyer" }] }] : []),
    ...(s.companies.length > 1 ? [{ name: "company", label: "Company", value: f.company ?? "", options: [first("All companies"), ...s.companies.map((c) => ({ value: c.id, label: c.name }))] }] : []),
  ];
  const shown = new Set(selects.map((x) => x.name));
  const rest = Object.fromEntries(FILTER_KEYS.filter((k) => f[k] && !shown.has(k) && k !== "q" && k !== "in").map((k) => [k, f[k]!]));
  const label = (k: string, v: string) => ({
    month: MONTHS[Number(v) - 1], term: v === "none" ? "Payment terms not known" : v.includes(",") ? `Payment after ${s.terms.get(v.split(",")[0])?.days ?? "?"} days` : s.terms.get(v)?.name, region: v === "Unknown" ? "Country not known" : REGIONS.find((x) => x === v),
    country: ALL_COUNTRIES.find((x) => x.code === v)?.name, lowcost: v === "1" ? "Low cost countries" : "Other countries", ccy: v, contract: v === "1" ? "Under contract" : "Without a contract", band: bandLabel(s, Number(v)), item: `Item ${v}`, gl: v === "none" ? "No GL account" : `GL account ${v}`, buyer: v === "none" ? "No buyer" : `Buyer ${s.buyers.get(v) ?? "unknown"}`, cc: `Cost centre ${v}`,
  } as Record<string, string | undefined>)[k] ?? v;
  const active = [...shown].some((k) => k !== "year" && f[k]) || Object.keys(rest).length > 0 || !!f.q;
  return (
    <div className="space-y-2">
      {r.elsewhere.length > 0 && <p role="status" className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">You are looking at {r.year}. Most of your purchases are from {r.elsewhere.length === 1 ? r.elsewhere[0] : `other years (${r.elsewhere[0]} to ${r.elsewhere[r.elsewhere.length - 1]})`}. <Link href={`${path}${filterQuery(f, { year: r.elsewhere.length === 1 ? String(r.elsewhere[0]) : "all" })}`} className="font-medium underline">{r.elsewhere.length === 1 ? `Show ${r.elsewhere[0]}` : "Show all years"}</Link></p>}
      <FilterForm selects={selects} hidden={{ ...rest, ...keep, ...(f.in ? { in: f.in } : {}) }} search={search ? f.q ?? "" : undefined} />
      {active && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {Object.entries(rest).map(([k, v]) => <Link key={k} href={`${path}${filterQuery(f, { [k]: undefined })}`} aria-label={`Remove filter ${label(k, v)}`} className="rounded-full bg-blue-50 px-3 py-1 font-medium text-blue-800 hover:bg-blue-100">{label(k, v)} ×</Link>)}
          <Link href={`${path}${filterQuery({ year: f.year, in: f.in })}`} className="text-blue-700 hover:underline">Clear filters</Link>
        </div>
      )}
    </div>
  );
}
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const bandLabel = (s: Spend, i: number) => {
  const from = s.bands[i - 1], to = s.bands[i];
  return !from ? `Under ${money(to, s.currency)}` : !to ? `${money(from, s.currency)} and more` : `${money(from, s.currency)} to ${money(to, s.currency)}`;
};
export function MissingRates({ s }: { s: Spend }) {
  if (!s.noRate.size) return null;
  return <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{[...s.noRate].map(([c, n]) => `${n} purchase${n === 1 ? "" : "s"} in ${c}`).join(" and ")} {[...s.noRate.values()].reduce((a, b) => a + b, 0) === 1 ? "is" : "are"} not counted, because the app has no exchange rate yet. Rates are loaded from the European Central Bank every working day.</p>;
}

export type Bar = { key: string; label: string; value: number; note?: string; href?: string };
export function Bars({ rows, currency, sum, empty = "No purchases." }: { rows: Bar[]; currency: string; sum: number; empty?: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-4 text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => {
        const body = (
          <>
            <span className="w-32 shrink-0 truncate text-slate-700 sm:w-40" title={r.label}>{r.label}</span>
            <span className="h-3 min-w-0 flex-1"><span className="block h-3 rounded-r bg-blue-600" style={{ width: `${max > 0 ? Math.max(0.5, (Math.max(0, r.value) / max) * 100) : 0}%` }} /></span>
            <span className="w-32 shrink-0 whitespace-nowrap text-right tabular-nums text-slate-900">{money(r.value, currency)} <span className="inline-block w-9 text-xs text-slate-500">{r.note ?? percent(r.value, sum)}</span></span>
          </>
        );
        const cls = "flex items-center gap-3 rounded px-1 py-1 text-sm";
        return <li key={r.key}>{r.href ? <Link href={r.href} title={`${r.label}: ${money(r.value, currency)}. Click to see the purchases.`} className={`${cls} hover:bg-slate-50`}>{body}</Link> : <span className={cls}>{body}</span>}</li>;
      })}
    </ul>
  );
}

export function Tile({ label, value, note, href, tone }: { label: string; value: string; note: string; href?: string; tone?: "amber" }) {
  const cls = `block rounded-xl border bg-white p-4 ${tone === "amber" ? "border-amber-300" : "border-slate-200"}`;
  const body = <><span className="block text-xs text-slate-500">{label}</span><span className="mt-0.5 block text-2xl font-semibold tabular-nums text-slate-900">{value}</span><span className="block text-xs text-slate-500">{note}</span></>;
  return href ? <Link href={href} className={`${cls} hover:border-blue-300`}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function NoSpend({ manage }: { manage: boolean }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">
      <p className="text-base font-medium text-slate-900">There are no purchases to show yet</p>
      <p className="mt-1">Purchase orders appear here as soon as they are sent to the supplier.</p>
      {manage && <p className="mt-1">You can also <Link href="/spend/upload" className="text-blue-700 underline">upload past purchases</Link> from your ERP or accounting.</p>}
    </div>
  );
}
