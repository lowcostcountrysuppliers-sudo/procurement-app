import Link from "next/link";
import type { ExpenseAccess, Problem } from "@/lib/expenses";
import { CLAIM_STATUS, TRIP_STATUS } from "@/lib/expense-rules";

export { Notice } from "../evaluations/ui";
export const card = "rounded-2xl border border-slate-200 bg-white p-5";
export const primary = "inline-flex items-center justify-center whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800";
export const secondary = "inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";
export const field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";

const TABS = [
  { key: "mine", href: "/expenses", label: "My expenses", show: () => true },
  { key: "pay", href: "/expenses/pay", label: "To pay", show: (a: ExpenseAccess) => a.finance },
  { key: "claims", href: "/expenses/claims", label: "All claims", show: (a: ExpenseAccess) => a.viewAll },
  { key: "overview", href: "/expenses/overview", label: "Overview", show: (a: ExpenseAccess) => a.viewAll },
  { key: "settings", href: "/expenses/settings", label: "Settings", show: (a: ExpenseAccess) => a.finance },
];

export function ExpenseHeader({ access, active, intro, children }: { access: ExpenseAccess; active: string; intro: string; children?: React.ReactNode }) {
  const tabs = TABS.filter((t) => t.show(access));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Expenses</h1><p className="text-sm text-slate-600">{intro}</p></div>
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
      {tabs.length > 1 && (
        <nav className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
          {tabs.map((t) => <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${t.key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{t.label}</Link>)}
        </nav>
      )}
    </div>
  );
}

const TONE: Record<string, string> = { DRAFT: "bg-slate-100 text-slate-700", IN_APPROVAL: "bg-amber-50 text-amber-800", APPROVED: "bg-blue-50 text-blue-800", PAID: "bg-green-50 text-green-700", REJECTED: "bg-red-50 text-red-700", CANCELLED: "bg-slate-100 text-slate-500" };
export function Status({ status, trip, sentBack, nothingToPay }: { status: string; trip?: boolean; sentBack?: boolean; nothingToPay?: boolean }) {
  const label = sentBack ? "Sent back to you" : nothingToPay ? "Approved, nothing to pay back" : trip ? TRIP_STATUS[status as keyof typeof TRIP_STATUS] : CLAIM_STATUS[status as keyof typeof CLAIM_STATUS];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${sentBack ? "bg-red-50 text-red-700" : TONE[status]}`}>{label}</span>;
}

export function Problems({ list }: { list: Problem[] }) {
  return list.map((p) => <span key={p.text} className={`mr-1 mt-1 inline-block rounded-md px-2 py-0.5 text-xs ${p.level === "stop" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{p.level === "stop" ? "Fix: " : ""}{p.text}</span>);
}

export function Tile({ label, value, note, href }: { label: string; value: string; note: string; href?: string }) {
  const body = <><span className="block text-xs text-slate-500">{label}</span><span className="mt-0.5 block text-2xl font-semibold tabular-nums text-slate-900">{value}</span><span className="block text-xs text-slate-500">{note}</span></>;
  const cls = "block rounded-xl border border-slate-200 bg-white p-4";
  return href ? <Link href={href} className={`${cls} hover:border-blue-300`}>{body}</Link> : <div className={cls}>{body}</div>;
}

// Shows the photo or PDF of a receipt beside the numbers.
export function Receipt({ id, mime, fileName, size, tall }: { id: string; mime: string; fileName: string; size: number; tall?: boolean }) {
  const src = `/expenses/${id}/receipt?v=${size}`; // a new address when the picture was turned, so the browser does not show the old one
  return (
    <figure className="space-y-2">
      {mime === "application/pdf"
        ? <iframe src={src} title={`Receipt ${fileName}`} className={`w-full rounded-lg border border-slate-200 bg-slate-50 ${tall ? "h-[70vh]" : "h-96"}`} />
        // eslint-disable-next-line @next/next/no-img-element -- private file behind a permission check, not a static asset
        : <a href={src} target="_blank" rel="noreferrer" title="Open in full size"><img src={src} alt={`Receipt ${fileName}`} className={`w-full rounded-lg border border-slate-200 bg-slate-50 object-contain ${tall ? "max-h-[70vh]" : "max-h-96"}`} /></a>}
      <figcaption className="truncate text-xs text-slate-500">{fileName} · <a href={src} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">Open</a></figcaption>
    </figure>
  );
}
