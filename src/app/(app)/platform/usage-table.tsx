import { monthlyUsage, USAGE_METRICS } from "@/lib/usage";

const monthName = (m: string) => new Date(`${m}-01`).toLocaleString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

export async function UsageTable({ tenantId }: { tenantId?: string }) {
  const { months, get } = await monthlyUsage(tenantId);
  return (
    <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <h2 className="px-4 pt-4 font-semibold text-slate-900">Monthly usage</h2>
      <p className="px-4 pb-3 text-xs text-slate-500">The last month is still running.</p>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
          <tr><th className="px-4 py-2 text-left font-medium">What</th>{months.map((m) => <th key={m} className="px-4 py-2 text-right font-medium">{monthName(m)}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {USAGE_METRICS.map((u) => (
            <tr key={u.key}>
              <td className="px-4 py-2 text-slate-900">{u.name}</td>
              {months.map((m, i) => { const n = get(u.key, m); return <td key={m} className={`px-4 py-2 text-right tabular-nums ${n === 0 ? "text-slate-400" : i === months.length - 1 ? "font-semibold text-slate-900" : ""}`}>{n}</td>; })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
