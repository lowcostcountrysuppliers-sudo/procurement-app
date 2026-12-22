import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageContracts, canViewContracts, daysUntil, noticeDeadline } from "@/lib/contracts";
import { DECISION_LABEL } from "@/lib/renewals";
import { formatDate, formatMoney } from "@/lib/po";
import { saveRenewal } from "../../actions";

const Q = {
  satisfied: { q: "Are you happy with this supplier?", a: { yes: "Yes", partly: "Partly", no: "No" } },
  needed: { q: "Do you still need these goods or services?", a: { yes: "Yes, the same", more: "Yes, more", less: "Yes, less", no: "No" } },
  price: { q: "Is the price still competitive?", a: { yes: "Yes", unsure: "Not sure", no: "No" } },
} as const;

export default async function RenewalAlertPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string; more?: string }> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) return <p className="text-slate-600">You do not have access to contracts.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId }, include: { supplier: true, owner: true, businessOwner: true, category: true, type: true, items: true } });
  if (!c) notFound();
  const manage = canManageContracts(user, c.companyId) || c.businessOwnerId === user.id;
  const notice = c.noticeDays ? noticeDeadline(c) : null;
  const dNotice = notice ? daysUntil(notice) : null;
  const dEnd = c.endDate ? daysUntil(c.endDate) : null;
  const since = new Date(); since.setUTCFullYear(since.getUTCFullYear() - 1);
  const [spend, poCount, decidedBy] = await Promise.all([
    db.purchaseOrder.aggregate({ where: { tenantId: user.tenantId, supplierId: c.supplierId, status: { in: ["APPROVED", "SENT", "ACKNOWLEDGED", "CLOSED"] }, createdAt: { gte: since }, currencyCode: c.currencyCode }, _sum: { netTotal: true } }),
    db.purchaseOrder.count({ where: { tenantId: user.tenantId, supplierId: c.supplierId, status: { in: ["APPROVED", "SENT", "ACKNOWLEDGED", "CLOSED"] }, createdAt: { gte: since } } }),
    c.renewalDecidedById ? db.user.findUnique({ where: { id: c.renewalDecidedById }, select: { name: true } }) : null,
  ]);
  const urgency = dNotice == null ? (dEnd != null && dEnd <= 30 ? "High" : dEnd != null && dEnd <= 90 ? "Medium" : "Low") : dNotice <= 14 ? "High" : dNotice <= 45 ? "Medium" : "Low";
  const urgencyCls = urgency === "High" ? "bg-orange-50 text-orange-700" : urgency === "Medium" ? "bg-amber-50 text-amber-700" : "bg-green-50 text-green-700";
  const value = Number(c.annualValue) ? formatMoney(c.annualValue, c.currencyCode) : Number(c.totalValue) ? `${formatMoney(c.totalValue, c.currencyCode)} in total` : "not set";
  const answers = (() => { try { return c.renewalNote ? JSON.parse(c.renewalNote) as Record<string, string> : {}; } catch { return { note: c.renewalNote ?? "" }; } })();
  const summary = [
    `${c.supplier.name} supplies ${c.category ? c.category.name.toLowerCase() : c.type?.name.toLowerCase() ?? "goods or services"} under contract ${c.number} “${c.name}”, with an annual value of ${value}.`,
    notice ? `The last day to give notice is ${formatDate(notice)}${dNotice! >= 0 ? `, in ${dNotice} days` : ", which has passed"}.` : "There is no notice period recorded.",
    c.endDate ? `The contract ${c.autoRenew ? "renews automatically for one year" : "ends"} on ${formatDate(c.endDate)}${c.autoRenew ? " unless it is cancelled in time" : ""}.` : "It has no end date.",
    poCount ? `In the last 12 months we placed ${poCount} purchase order${poCount > 1 ? "s" : ""}${Number(spend._sum.netTotal) ? ` worth ${formatMoney(spend._sum.netTotal, c.currencyCode)}` : ""} with this supplier.` : "No purchase orders were placed with this supplier in the last 12 months.",
    c.items.length ? `${c.items.length} priced item${c.items.length > 1 ? "s are" : " is"} on the contract.` : "",
  ].filter(Boolean);
  const box = "rounded-2xl border border-slate-200 bg-white shadow-sm";

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href={`/contracts/${id}`} className="text-sm text-blue-700 hover:underline">← {c.number} {c.name}</Link>
      <div className="flex items-center gap-3">
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-indigo-50 text-xl">🔔<span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-orange-500" /></span>
        <h1 className="text-2xl font-semibold text-slate-900">Renewal alert</h1>
      </div>
      {sp.msg && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{sp.msg}</p>}
      {sp.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}

      <section className={`${box} flex flex-wrap items-center gap-4 p-5`}>
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-xl font-semibold text-white">{c.supplier.name.slice(0, 1).toUpperCase()}</span>
        <div className="flex-1">
          <p className="text-lg font-semibold text-slate-900">{c.supplier.name}</p>
          <p className="text-sm text-slate-500">{c.name} · {c.number}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${urgencyCls}`}>{urgency} urgency</span>
      </section>

      <section className={`${box} space-y-2 p-5`}>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Description</p>
        <p className="text-lg font-semibold text-slate-900">👋 Hey there{user.name ? ` ${user.name.split(" ")[0]}` : ""}</p>
        <p className="text-slate-700">{notice && dNotice! >= 0 ? <>This contract reaches its notice deadline in <b>{dNotice} days</b>.</> : dEnd != null && dEnd >= 0 ? <>This contract {c.autoRenew ? "renews" : "ends"} in <b>{dEnd} days</b>.</> : <>This contract needs a renewal decision.</>} Please answer a few quick questions so we can decide in time whether to <b>renew</b>, <b>renegotiate</b> or <b>let it end</b>.</p>
      </section>

      <section className={`${box} overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs text-slate-500">
          <span className="font-semibold uppercase tracking-wide">Review</span>
          <span>{formatDate(new Date())} · Contract owner: {c.owner.name}</span>
        </div>
        <div className="space-y-3 p-5">
          <h2 className="text-lg font-semibold text-slate-900">Contract renewal summary</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-indigo-50 p-3"><p className="text-xs text-indigo-600">Annual value</p><p className="font-semibold text-slate-900">{value}</p></div>
            <div className="rounded-xl bg-orange-50 p-3"><p className="text-xs text-orange-600">Last day to cancel</p><p className="font-semibold text-slate-900">{notice ? formatDate(notice) : "—"}</p></div>
            <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{c.autoRenew ? "Renews on" : "Ends on"}</p><p className="font-semibold text-slate-900">{formatDate(c.endDate) || "—"}</p></div>
          </div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Executive summary</p>
          <p className="text-slate-700">{(sp.more ? summary : summary.slice(0, 2)).join(" ")}</p>
          {!sp.more && summary.length > 2 && <Link href={`/contracts/${id}/renewal?more=1`} className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">Read more</Link>}
          {sp.more && <Link href={`/contracts/${id}`} className="inline-block rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Open the full contract</Link>}
        </div>
      </section>

      {c.renewalDecision && (
        <section className="rounded-2xl border border-green-200 bg-green-50 p-5 text-sm text-green-900">
          <p className="font-semibold">Decision: {DECISION_LABEL[c.renewalDecision]}</p>
          <p>By {decidedBy?.name ?? "—"} on {formatDate(c.renewalDecidedAt)}.{answers.note ? ` “${answers.note}”` : ""}</p>
          {c.renewalDecision === "end" && notice && <p className="mt-1">Next: send the written notice to {c.supplier.name} before {formatDate(notice)}. Automatic renewal is switched off.</p>}
          {c.renewalDecision === "renegotiate" && <p className="mt-1">Next: <Link href={`/contracts/new?parent=${c.id}`} className="font-medium underline">start the new contract</Link> and negotiate it with the supplier.</p>}
        </section>
      )}

      {manage && c.status === "ACTIVE" && (
        <form action={saveRenewal} className={`${box} space-y-4 p-5`}>
          <input type="hidden" name="id" value={id} />
          <h2 className="text-lg font-semibold text-slate-900">{c.renewalDecision ? "Change the decision" : "A few questions"}</h2>
          {Object.entries(Q).map(([k, v]) => (
            <fieldset key={k}>
              <legend className="mb-1 text-sm font-medium text-slate-800">{v.q}</legend>
              <div className="flex flex-wrap gap-2">
                {Object.entries(v.a).map(([val, label]) => (
                  <label key={val} className="cursor-pointer"><input type="radio" name={k} value={val} defaultChecked={answers[k] === val} className="peer sr-only" /><span className="block rounded-full border border-slate-300 px-3 py-1.5 text-sm peer-checked:border-indigo-600 peer-checked:bg-indigo-600 peer-checked:text-white">{label}</span></label>
                ))}
              </div>
            </fieldset>
          ))}
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-800">Your decision</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {[["renew", "✓ Renew", "Keep it running as it is"], ["renegotiate", "↻ Renegotiate", "New terms or a new contract"], ["end", "✕ Let it end", "Cancel before the deadline"]].map(([val, label, hint]) => (
                <label key={val} className="cursor-pointer"><input type="radio" name="decision" value={val} required defaultChecked={c.renewalDecision === val} className="peer sr-only" /><span className="block rounded-xl border-2 border-slate-200 p-3 peer-checked:border-indigo-600 peer-checked:bg-indigo-50"><b className="block text-slate-900">{label}</b><span className="text-xs text-slate-500">{hint}</span></span></label>
              ))}
            </div>
          </fieldset>
          {!c.autoRenew && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="extend" /> If renewing: extend the end date by one year now</label>}
          <textarea name="note" rows={2} defaultValue={answers.note ?? ""} placeholder="Comment (optional)" aria-label="Comment" className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <button className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Save decision</button>
        </form>
      )}
    </div>
  );
}
