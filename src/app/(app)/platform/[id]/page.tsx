import Link from "next/link";
import { notFound } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { db } from "@/lib/db";
import { INTEGRATIONS, MODULES, moduleOn, SWITCHES } from "@/lib/modules";
import { isPlatformAdmin, requirePlatformAdmin } from "@/lib/platform";
import { formatDate, isoDate } from "@/lib/po";
import { CURRENCIES } from "@/lib/reference-data";
import { LOCK_AFTER_DAYS, lockDate, subscriptionState } from "@/lib/subscription";
import { formatMb, recentUserIds, storageByTenant } from "@/lib/usage";
import { xeroPlaces, xeroPlacesUsed } from "@/lib/xero";
import { customerAction, saveCustomer } from "../actions";
import { UsageTable } from "../usage-table";
import { StateBadge } from "../state-badge";

const input = "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm";
const plainBtn = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50";
const FIELD: Record<string, string> = { trialEndsAt: "Trial end", paidFrom: "Paid from", paidUntil: "Paid until", seats: "Seats", pricePerUser: "Price per user", priceCurrency: "Currency", platformNotes: "Notes", modulesOff: "Switched off" };
const moduleNames = (v: string) => v.split(", ").map((k) => SWITCHES.find((m) => m.key === k)?.name ?? k).join(", ");

// Saved dates look like 2026-12-25.
const plain = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? formatDate(new Date(String(v))) : String(v));
function describe(action: string, details: unknown) {
  const d = (details ?? {}) as { until?: string; changes?: { field: string; from: unknown; to: unknown }[] };
  if (action === "platform.trial_extended") return `Free trial extended to ${plain(d.until)}`;
  if (action === "platform.suspended") return "Paused";
  if (action === "platform.reactivated") return "Opened again";
  const show = (v: unknown) => (v === null ? "empty" : plain(v));
  // Both lists hold what is switched off, so the difference says what was switched on or off.
  const switched = (from: unknown, to: unknown) => {
    const list = (v: unknown) => String(v ?? "").split(", ").filter(Boolean), a = list(from), b = list(to);
    return [...a.filter((k) => !b.includes(k)).map((k) => `${moduleNames(k)} switched on`), ...b.filter((k) => !a.includes(k)).map((k) => `${moduleNames(k)} switched off`)].join("; ");
  };
  return (d.changes ?? []).map((c) => (c.field === "modulesOff" ? switched(c.from, c.to) : c.field === "platformNotes" ? "Notes changed" : `${FIELD[c.field] ?? c.field}: ${show(c.from)} → ${show(c.to)}`)).join("; ");
}

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; msg?: string }> }) {
  await requirePlatformAdmin();
  const { id } = await params;
  const { error, msg } = await searchParams;
  const t = await db.tenant.findUnique({
    where: { id },
    include: {
      companies: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, countryCode: true, currencyCode: true } },
      users: { orderBy: { name: "asc" }, select: { id: true, msObjectId: true, name: true, email: true, isActive: true, lastLoginAt: true, memberships: { select: { role: { select: { name: true } } } } } },
      invitation: { select: { createdAt: true } },
      teamsChannels: { select: { failedAt: true } }, xeroLinks: { where: { refreshToken: { not: null } }, select: { orgName: true, brokenAt: true } },
      quickbooksLinks: { where: { refreshToken: { not: null } }, select: { orgName: true, brokenAt: true } },
      _count: { select: { purchaseOrders: true, contracts: true, suppliers: true } },
    },
  });
  if (!t) notFound();
  const [recent, storage] = await Promise.all([recentUserIds(id), storageByTenant()]);
  const history = await db.auditLog.findMany({ where: { tenantId: id, entityType: "Tenant", action: { startsWith: "platform." } }, orderBy: { createdAt: "desc" }, take: 20 });
  const own = t.users.some(isPlatformAdmin);
  const sub = subscriptionState(t, own);
  const active = t.users.filter((u) => u.isActive).length;
  const byRole = new Map<string, number>();
  for (const u of t.users.filter((x) => x.isActive)) for (const r of new Set(u.memberships.map((m) => m.role.name))) byRole.set(r, (byRole.get(r) ?? 0) + 1);

  const linked = {
    microsoft: { on: !!t.msTenantId || t.teamsChannels.length > 0, text: [t.msTenantId && (t.msDomain ?? "Directory connected"), t.msTenantId && `${t.users.filter((u) => u.isActive && u.msObjectId).length} of ${active} people have signed in with Microsoft`, t.teamsChannels.length > 0 && `${t.teamsChannels.length} Teams channel${t.teamsChannels.length === 1 ? "" : "s"}`, t.teamsChannels.some((c) => c.failedAt) && "a channel does not answer"], off: "Off: nobody signs in with Microsoft and Teams gets no messages. People without a password need a new one from their company admin." },
    xero: { on: t.xeroLinks.length > 0, text: [...t.xeroLinks.map((l) => l.orgName), t.xeroLinks.some((l) => l.brokenAt) && "must be connected again"], off: `Off: the connection ends and its place is free again. ${await xeroPlacesUsed()} of ${xeroPlaces()} places are used.` },
    quickbooks: { on: t.quickbooksLinks.length > 0, text: [...t.quickbooksLinks.map((l) => l.orgName), t.quickbooksLinks.some((l) => l.brokenAt) && "must be connected again"], off: "Off: the connection ends." },
  };

  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/platform" className="text-sm text-blue-700 hover:underline">← All customers</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{t.name}</h1>
        <StateBadge state={sub.state} />
        {sub.endsAt && <span className="text-sm text-slate-600">{sub.daysLeft! < 0 ? `ended on ${formatDate(sub.endsAt)}` : `until ${formatDate(sub.endsAt)} (${sub.daysLeft} days left)`}</span>}
      </div>
      <p className="text-sm text-slate-600">
        Joined {formatDate(t.createdAt)}{t.invitation && " after your invitation"} · {t.companies.map((c) => `${c.name} (${c.countryCode}, ${c.currencyCode})`).join(", ")} · {t._count.purchaseOrders} POs, {t._count.contracts} contracts, {t._count.suppliers} suppliers · uploaded files: {formatMb(storage.get(id) ?? 0)}
      </p>
      {sub.state === "EXPIRED" && sub.endsAt && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">This company is locked automatically on {formatDate(lockDate(sub.endsAt))}. To prevent that, extend the trial or enter a new paid period.</p>}
      {sub.state === "LOCKED" && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">Locked: nobody can sign in, because the period ended {LOCK_AFTER_DAYS} or more days ago. Extend the trial or enter a new paid period to open it again at once. All data is kept.</p>}
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{msg}</p>}

      <form action={customerAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={t.id} />
        {!own && !t.suspendedAt && <>
          <SubmitButton name="op" value="extend_14" className={plainBtn}>Extend trial 14 days</SubmitButton>
          <SubmitButton name="op" value="extend_month" className={plainBtn}>Extend trial 1 month</SubmitButton>
        </>}
        {!own && (t.suspendedAt
          ? <SubmitButton name="op" value="reactivate" className="rounded-md bg-green-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-800">Open this company again</SubmitButton>
          : <SubmitButton name="op" value="suspend" title="Signs everyone out and blocks sign-in. All data is kept and you can undo it." className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700 hover:bg-red-50">Pause this company</SubmitButton>)}
        {own && <span className="text-sm text-slate-600">Your own company never expires and cannot be paused.</span>}
      </form>

      <form key={history[0]?.id ?? "new"} action={saveCustomer} className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <input type="hidden" name="id" value={t.id} />
        <div className="grid gap-4 sm:grid-cols-3">
          <h2 className="font-semibold text-slate-900 sm:col-span-3">Trial and paid period</h2>
          <label>Free trial ends<DateInput name="trialEndsAt" defaultValue={isoDate(t.trialEndsAt)} className={input} /></label>
          <label>Paid from<DateInput name="paidFrom" defaultValue={isoDate(t.paidFrom)} className={input} /></label>
          <label>Paid until (empty = no end date)<DateInput name="paidUntil" defaultValue={isoDate(t.paidUntil)} className={input} /></label>
          <h2 className="font-semibold text-slate-900 sm:col-span-3">Seats and price</h2>
          <label>User seats (empty = no limit)<input type="number" min={1} step={1} name="seats" defaultValue={t.seats ?? ""} className={input} /></label>
          <label>Price per user per month<input type="number" min={0} step="0.01" name="pricePerUser" defaultValue={t.pricePerUser?.toString() ?? ""} className={input} /></label>
          <label>Currency<select name="priceCurrency" defaultValue={t.priceCurrency} className={input}>{CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} – {c.name}</option>)}</select></label>
        </div>
        {t.seats !== null && active > t.seats && <p className="text-amber-700">{active} users are active but only {t.seats} seats are set. Nobody is signed out, but no new users can be added.</p>}
        <fieldset>
          <legend className="font-semibold text-slate-900">Modules</legend>
          <p className="mt-1 text-xs text-slate-500">Off hides the module and blocks its pages. The data is kept. Supplier Master is always on, because the other modules need it.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {MODULES.map((m) => (
              <label key={m.key} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                <input type="checkbox" name={`module_${m.key}`} defaultChecked={moduleOn(t, m.key)} className="mt-0.5 h-4 w-4" />
                <span><span className="font-medium text-slate-900">{m.name}</span><span className="block text-xs text-slate-500">{m.text}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="font-semibold text-slate-900">Integrations</legend>
          <p className="mt-1 text-xs text-slate-500">Off hides the link in their Settings and stops it. The choices they made are kept. A company uses one accounting program at a time, so no invoice is booked twice.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {INTEGRATIONS.map((m) => { const l = linked[m.key]; return (
              <label key={m.key} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
                <input type="checkbox" name={`module_${m.key}`} defaultChecked={moduleOn(t, m.key)} className="mt-0.5 h-4 w-4" />
                <span className="flex-1"><span className="font-medium text-slate-900">{m.name}</span> <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ${l.on ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-600"}`}>{l.on ? "Connected" : "Not connected"}</span><span className="block text-xs text-slate-500">{l.text.filter(Boolean).join(" · ") || m.text}</span><span className="mt-1 block text-xs text-slate-500">{l.off}</span></span>
              </label>
            ); })}
          </div>
        </fieldset>
        <label className="block">Your notes (only you see them)<textarea name="platformNotes" rows={2} maxLength={2000} defaultValue={t.platformNotes ?? ""} className={input} /></label>
        <SubmitButton className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Save</SubmitButton>
      </form>

      <UsageTable tenantId={t.id} />

      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <h2 className="px-4 pt-4 font-semibold text-slate-900">Users: {active} can sign in{t.seats !== null && ` of ${t.seats} seats`}, {t.users.filter((u) => u.isActive && recent.has(u.id)).length} used the app in the last 30 days</h2>
        <p className="px-4 pb-3 text-xs text-slate-500">{[...byRole].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r}`).join(" · ")}</p>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{["Name", "Email", "Role", "Status", "Last sign-in"].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {t.users.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-2 font-medium text-slate-900">{u.name}</td>
                <td className="px-4 py-2">{u.email}</td>
                <td className="px-4 py-2">{[...new Set(u.memberships.map((m) => m.role.name))].join(", ")}</td>
                <td className="px-4 py-2">{!u.isActive ? "Switched off" : recent.has(u.id) ? "Active" : "Inactive"}</td>
                <td className="px-4 py-2">{formatDate(u.lastLoginAt) || "Never"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">Your changes</h2>
        {history.length ? <ul className="mt-2 space-y-1">{history.map((h) => <li key={h.id} className="flex gap-3"><span className="shrink-0 text-slate-500">{formatDate(h.createdAt)}</span><span>{describe(h.action, h.details)}</span></li>)}</ul> : <p className="mt-1 text-slate-500">No changes yet.</p>}
      </section>
    </div>
  );
}
