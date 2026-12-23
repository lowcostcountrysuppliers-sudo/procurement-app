import Link from "next/link";
import { db } from "@/lib/db";
import { MODULES, moduleOn } from "@/lib/modules";
import { requirePlatformAdmin } from "@/lib/platform";
import { formatDate, formatMoney } from "@/lib/po";
import { addMonths, platformEmails, subscriptionState, today, type SubState } from "@/lib/subscription";
import { STATE_LABEL, StateBadge } from "./state-badge";

const STATES: SubState[] = ["TRIAL", "PAID", "EXPIRED", "LOCKED", "SUSPENDED", "OWN"];
const SOON_DAYS = 14;
const needsAttention = (r: { soon: boolean; sub: { state: SubState } }) => r.soon || r.sub.state === "EXPIRED" || r.sub.state === "LOCKED";

export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ q?: string; state?: string }> }) {
  await requirePlatformAdmin();
  const { q = "", state = "" } = await searchParams;
  const own = platformEmails();
  const [tenants, activeUsers, lastLogins] = await Promise.all([
    db.tenant.findMany({
      orderBy: { createdAt: "desc" },
      include: { companies: { select: { countryCode: true }, take: 1, orderBy: { createdAt: "asc" } }, users: { where: { email: { in: own } }, select: { id: true } }, _count: { select: { purchaseOrders: true, contracts: true, suppliers: true } } },
    }),
    db.user.groupBy({ by: ["tenantId"], where: { isActive: true }, _count: true }),
    db.user.groupBy({ by: ["tenantId"], _max: { lastLoginAt: true } }),
  ]);
  const userCount = new Map(activeUsers.map((u) => [u.tenantId, u._count]));
  const lastLogin = new Map(lastLogins.map((u) => [u.tenantId, u._max.lastLoginAt]));
  const rows = tenants.map((t) => {
    const sub = subscriptionState(t, t.users.length > 0);
    const users = userCount.get(t.id) ?? 0;
    // Invoiced per seat when seats are agreed, otherwise per active user.
    const monthly = sub.state === "PAID" && t.pricePerUser ? Number(t.pricePerUser) * (t.seats ?? users) : 0;
    return { t, sub, users, monthly, lastLogin: lastLogin.get(t.id) ?? null, soon: (sub.state === "TRIAL" || sub.state === "PAID") && sub.daysLeft !== null && sub.daysLeft <= SOON_DAYS };
  });
  const count = (s: SubState) => rows.filter((r) => r.sub.state === s).length;
  const revenue = new Map<string, number>();
  for (const r of rows) if (r.monthly) revenue.set(r.t.priceCurrency, (revenue.get(r.t.priceCurrency) ?? 0) + r.monthly);
  const attention = rows.filter((r) => needsAttention(r)).length;
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!needle || r.t.name.toLowerCase().includes(needle)) && (!state || (state === "ATTENTION" ? needsAttention(r) : r.sub.state === state)));

  const first = addMonths(new Date(Date.UTC(today().getUTCFullYear(), today().getUTCMonth(), 1)), -11);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = addMonths(first, i);
    return { label: m.toLocaleString("en-GB", { month: "short", timeZone: "UTC" }), key: m.toISOString().slice(0, 7), n: rows.filter((r) => r.t.createdAt.toISOString().slice(0, 7) === m.toISOString().slice(0, 7)).length };
  });
  const peak = Math.max(1, ...months.map((m) => m.n));

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Platform</h1>
        <p className="text-sm text-slate-600">All customers of your software. Only you can see this page. You see counts here, never a customer&apos;s orders or contracts.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Tile label="Customer companies" value={String(rows.length)} />
        <Tile label="On free trial" value={String(count("TRIAL"))} />
        <Tile label="Paying" value={String(count("PAID"))} note={[...revenue].map(([c, v]) => `${formatMoney(v, c)} per month`).join(" + ") || "no monthly income yet"} />
        <Tile label="Active users" value={String(rows.reduce((s, r) => s + r.users, 0))} />
        <Tile label="Need your attention" value={String(attention)} note={`ended, locked, or ends within ${SOON_DAYS} days`} warn={attention > 0} />
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-900">New companies per month</h2>
        <ul className="mt-4 flex h-28 items-end gap-2">
          {months.map((m) => (
            <li key={m.key} title={`${m.key}: ${m.n}`} className="flex h-full flex-1 flex-col items-center justify-end gap-1 text-xs text-slate-500">
              {m.n > 0 && <span className="font-medium text-slate-900">{m.n}</span>}
              <span className="w-full max-w-10 rounded-t bg-blue-600" style={{ height: `${(m.n / peak) * 65}%`, minHeight: m.n ? 4 : 1 }} />
              {m.label}
            </li>
          ))}
        </ul>
      </section>

      <form className="flex flex-wrap items-center gap-2 text-sm">
        <input name="q" defaultValue={q} placeholder="Search company" aria-label="Search company" className="rounded-md border border-slate-300 bg-white px-3 py-2" />
        <select name="state" defaultValue={state} aria-label="Status" className="rounded-md border border-slate-300 bg-white px-3 py-2">
          <option value="">All statuses</option>
          <option value="ATTENTION">Need attention</option>
          {STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
        </select>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50">Show</button>
        {(q || state) && <Link href="/platform" className="text-blue-700 hover:underline">Clear</Link>}
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{["Company", "Status", "Ends", "Users", "Per month", "Modules off", "POs / contracts / suppliers", "Last sign-in", "Joined"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map(({ t, sub, users, monthly, lastLogin: last, soon }) => (
              <tr key={t.id}>
                <td className="px-4 py-3"><Link href={`/platform/${t.id}`} className="font-medium text-blue-700 hover:underline">{t.name}</Link> <span className="text-xs text-slate-500">{t.companies[0]?.countryCode}</span></td>
                <td className="px-4 py-3"><StateBadge state={sub.state} /></td>
                <td className={`whitespace-nowrap px-4 py-3 ${needsAttention({ soon, sub }) ? "font-medium text-amber-700" : ""}`}>{sub.endsAt ? <>{formatDate(sub.endsAt)}<span className="block text-xs">{sub.daysLeft! < 0 ? `${-sub.daysLeft!} days ago` : `${sub.daysLeft} days left`}</span></> : sub.state === "PAID" ? "No end date" : "–"}</td>
                <td className="whitespace-nowrap px-4 py-3">{users}{t.seats !== null && ` of ${t.seats}`}</td>
                <td className="whitespace-nowrap px-4 py-3">{monthly ? formatMoney(monthly, t.priceCurrency) : "–"}</td>
                <td className="px-4 py-3">{MODULES.filter((m) => !moduleOn(t, m.key)).map((m) => m.name).join(", ") || "–"}</td>
                <td className="whitespace-nowrap px-4 py-3">{t._count.purchaseOrders} / {t._count.contracts} / {t._count.suppliers}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(last) || "Never"}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(t.createdAt)}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={9} className="px-4 py-6 text-center text-slate-500">No company matches.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tile({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className={`text-2xl font-semibold ${warn ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
      <p className="text-xs text-slate-600">{label}</p>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
}
