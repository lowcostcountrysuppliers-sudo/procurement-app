import Link from "next/link";
import { today } from "@/lib/dates";
import { formatDate } from "@/lib/po";

export { card, field, Notice, primary, secondary } from "../expenses/ui";
export const qty = (n: unknown) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 4 });

export function ReceiptTabs({ active, open }: { active: "open" | "done"; open: number }) {
  return (
    <nav className="flex gap-1 border-b border-slate-200">
      {([["open", "/goods-receipt", `To receive (${open})`], ["done", "/goods-receipt?show=done", "Received"]] as const).map(([key, href, label]) => (
        <Link key={key} href={href} aria-current={key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{label}</Link>
      ))}
    </nav>
  );
}

export function Expected({ date }: { date: Date | null }) {
  if (!date) return <span className="text-slate-500">No date</span>;
  const late = Math.round((today().getTime() - date.getTime()) / 86_400_000);
  if (late < 0) return formatDate(date);
  return <span title={formatDate(date)} className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${late ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{late ? `${late} day${late === 1 ? "" : "s"} late` : "Today"}</span>;
}

export function Bar({ part }: { part: number }) {
  return <span className="mt-1.5 block h-1.5 w-32 overflow-hidden rounded-full bg-slate-200"><span className={`block h-full rounded-full ${part >= 1 ? "bg-green-600" : "bg-green-500"}`} style={{ width: `${Math.min(100, Math.max(0, part * 100))}%` }} /></span>;
}
