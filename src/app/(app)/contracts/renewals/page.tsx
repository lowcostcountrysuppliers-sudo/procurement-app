import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canViewContracts } from "@/lib/contracts";
import { atRisk, DECISION_LABEL, renewalItems, weekStart } from "@/lib/renewals";
import { contractValueSummary, valueByCategory } from "@/lib/contract-stats";
import { formatDate, formatMoney } from "@/lib/po";
import { AT_RISK_NOTE, AtRiskList, CategoryDonut, RenewalCalendar } from "@/components/renewal-calendar";

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) return <p className="text-slate-600">You do not have access to contracts.</p>;
  const sp = await searchParams;
  const week = Math.max(-52, Math.min(104, Number(sp.week) || 0));
  const { items, currency } = await renewalItems(user, 400);
  const monday = weekStart(week);
  const risk = atRisk(items);
  const in90 = items.filter((i) => i.daysToKey <= 90);
  const valueAtRisk = risk.reduce((s, i) => s + (i.valueCompany ?? 0), 0);
  const decided = in90.filter((i) => i.decision).length;
  const cats = await valueByCategory(user, currency);
  const cv = await contractValueSummary(user, currency);
  const nextRenewal = items.find((i) => i.keyDate >= monday);
  const kpi = (label: string, value: string, sub?: string, cls = "text-slate-900") => (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs text-indigo-600">{label}</p><p className={`mt-1 text-2xl font-semibold ${cls}`}>{value}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</div>
  );
  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/contracts" className="text-sm text-blue-700 hover:underline">← Contracts</Link>
          <h1 className="text-3xl font-light text-slate-900">Renewal management</h1>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpi("Decisions due in 90 days", String(in90.length), `${decided} decided`)}
        {kpi(`Signed contracts value ${cv.year}`, formatMoney(cv.thisYear, currency), `${cv.active} active · ${formatMoney(cv.toSignValue, currency)} approved, to sign`)}
        {kpi("Contracts at risk", `${risk.length} · ${formatMoney(valueAtRisk, currency)}`, "decision due within 30 days, none recorded", risk.length ? "text-orange-600" : "text-slate-900")}
        {kpi("Auto-renewing in 90 days", String(in90.filter((i) => i.autoRenew && i.decision !== "end").length), "renew unless cancelled")}
      </div>
      <RenewalCalendar items={items} monday={monday} prevHref={`/contracts/renewals?week=${week - 1}`} nextHref={`/contracts/renewals?week=${week + 1}`} nextRenewal={nextRenewal} />
      <div className="grid gap-5 lg:grid-cols-[1fr_16rem]">
        <AtRiskList items={risk} max={8} />
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm"><p className="text-xs text-indigo-600">Total contract value at risk</p><p className="text-2xl font-semibold text-slate-900">{formatMoney(valueAtRisk, currency)}</p><p className="mt-1 text-[10px] leading-tight text-slate-400">{AT_RISK_NOTE}</p></div>
          <CategoryDonut data={cats} />
        </div>
      </div>
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="px-5 pt-4 font-semibold text-slate-900">All upcoming renewals</h2>
        <table className="mt-2 w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{["Contract", "Supplier", "Owner", "Value / year", "Last day to cancel", "Ends", "Decision"].map((h) => <th key={h} className={`whitespace-nowrap px-4 py-2 font-medium ${h === "Value / year" ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((i) => (
              <tr key={i.id} className="hover:bg-slate-50">
                <td className="px-4 py-2"><Link href={`/contracts/${i.id}/renewal`} className="font-medium text-blue-700 hover:underline">{i.number} {i.name}</Link></td>
                <td className="px-4 py-2">{i.supplier}</td><td className="px-4 py-2">{i.owner}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right">{i.annualValue ? formatMoney(i.annualValue, i.currencyCode) : ""}</td>
                <td className="whitespace-nowrap px-4 py-2">{i.notice ? formatDate(i.notice) : "—"}</td>
                <td className="whitespace-nowrap px-4 py-2">{formatDate(i.endDate)}{i.autoRenew ? <span className="ml-1 text-xs text-slate-500">(auto-renews)</span> : null}</td>
                <td className="px-4 py-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${i.badge.cls}`}>{i.decision ? DECISION_LABEL[i.decision] : i.badge.label}</span></td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No active contracts with an end date in the next year.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
