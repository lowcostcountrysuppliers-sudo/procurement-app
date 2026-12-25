import Link from "next/link";
import { formatDate } from "@/lib/dates";
import { daysBetween, daysText, TICKET_STATUS, type Status as StatusKey } from "@/lib/ticket-rules";
import type { TicketAccess } from "@/lib/tickets";

export { card, field, Notice, primary, secondary } from "../expenses/ui";
const pill = "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium";

export function TicketHeader({ access, active, intro, children }: { access: TicketAccess; active: "me" | "mine" | "department" | "all" | "report"; intro: string; children?: React.ReactNode }) {
  const works = access.team.length > 0;
  const tabs = [
    { key: "me", href: "/tickets", label: "For me", show: works || active === "me" }, { key: "mine", href: "/tickets?tab=mine", label: "I opened", show: true }, { key: "department", href: "/tickets/department", label: "My department", show: works },
    { key: "all", href: "/tickets?tab=all", label: "All tickets", show: access.admin }, { key: "report", href: "/tickets/report", label: "Report", show: access.admin || access.leads.length > 0 },
  ].filter((t) => t.show);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Tickets</h1><p className="text-sm text-slate-600">{intro}</p></div>
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
      {tabs.length > 1 && (
        <nav aria-label="Tickets" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
          {tabs.map((t) => <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${t.key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{t.label}</Link>)}
        </nav>
      )}
    </div>
  );
}

const TONE: Record<StatusKey, string> = { OPEN: "bg-blue-50 text-blue-800", IN_PROGRESS: "bg-amber-50 text-amber-800", CLOSED: "bg-green-50 text-green-700" };
export const Status = ({ status }: { status: StatusKey }) => <span className={`${pill} ${TONE[status]}`}>{TICKET_STATUS[status]}</span>;
export const Urgent = () => <span className={`${pill} bg-red-50 text-red-700`}>Urgent</span>;
export const Private = () => <span className={`${pill} bg-slate-100 text-slate-600`}>Private</span>;
export function Needed({ by, today, closed }: { by: Date; today: Date; closed?: boolean }) {
  const late = daysBetween(by, today);
  if (closed || late < 0) return <span className="whitespace-nowrap">{formatDate(by)}</span>;
  return <span title={formatDate(by)} className={`${pill} ${late ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{late ? `${daysText(late)} late` : "Today"}</span>;
}
export const Chip = ({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) => (
  <Link href={href} aria-current={on ? "true" : undefined} className={`whitespace-nowrap rounded-full border px-4 py-1.5 text-sm font-medium ${on ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{children}</Link>
);
