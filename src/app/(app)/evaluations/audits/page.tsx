import Link from "next/link";
import { redirect } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { addMonths, today } from "@/lib/dates";
import { isoDate } from "@/lib/po";
import { canManageEvaluations } from "@/lib/evaluations";
import { AUDIT_LABEL, AUDIT_STYLE, auditState, type AuditState } from "@/lib/evaluation-shared";
import { SubmitButton } from "@/components/submit-button";
import { planAllAudits, saveAudit } from "../actions";
import { EvaluationHeader, Notice, input, primary, secondary } from "../ui";

const CARDS: AuditState[] = ["overdue", "soon", "planned", "none", "exempt"];
const PAGE_SIZE = 50;

export default async function AuditsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canManageEvaluations(user)) redirect("/evaluations");
  const { q = "", state = "", page = "1", msg, error } = await searchParams;
  const now = today(), soon = user.tenant.auditReminderDays;
  const suppliers = (await db.supplier.findMany({ where: { tenantId: user.tenantId, status: { not: "ARCHIVED" } }, orderBy: [{ plannedAuditDate: { sort: "asc", nulls: "last" } }, { name: "asc" }], select: { id: true, name: true, number: true, status: true, lastAuditDate: true, plannedAuditDate: true, auditExempt: true } }))
    .map((s) => ({ ...s, state: auditState(s, now, soon) }));
  const count = (k: AuditState) => suppliers.filter((s) => s.state === k).length;
  const rows = suppliers.filter((s) => (!state || s.state === state) && `${s.name} ${s.number}`.toLowerCase().includes(q.toLowerCase()));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE)), pageNo = Math.min(pages, Math.max(1, Number(page) || 1));
  const params = (extra: Record<string, string> = {}) => new URLSearchParams({ ...(q && { q }), ...(state && { state }), ...(pageNo > 1 && { page: String(pageNo) }), ...extra }).toString();
  const unplanned = suppliers.filter((s) => s.state === "none" && s.status === "ACTIVE").length;

  return (
    <div className="max-w-6xl space-y-5">
      <EvaluationHeader active="audits" />
      <Notice msg={msg} error={error} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {CARDS.map((k) => (
          <Link key={k} href={state === k ? "/evaluations/audits" : `/evaluations/audits?state=${k}`} className={`rounded-xl border bg-white px-4 py-3 hover:border-blue-300 ${state === k ? "border-blue-500" : "border-slate-200"}`}>
            <span className="block text-2xl font-semibold text-slate-900">{count(k)}</span><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${AUDIT_STYLE[k]}`}>{AUDIT_LABEL[k]}</span>
          </Link>
        ))}
      </div>
      {unplanned > 0 && (
        <form action={planAllAudits} className="flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-slate-800">
          <span className="flex-1">{unplanned} active supplier{unplanned === 1 ? " has" : "s have"} no planned audit. Give {unplanned === 1 ? "it" : "them all"} a first date. You can change single suppliers afterwards.</span>
          <DateInput name="date" required min={isoDate(now)} defaultValue={isoDate(addMonths(now, 12))} aria-label="First audit date" className={input} />
          <SubmitButton className={primary}>Plan audits</SubmitButton>
        </form>
      )}
      <form className="flex flex-wrap gap-2">
        {state && <input type="hidden" name="state" value={state} />}
        <input name="q" defaultValue={q} placeholder="Search supplier…" aria-label="Search supplier" className={`${input} min-w-60`} />
        <button className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white">Search</button>
      </form>
      <p className="text-sm text-slate-600">After an audit, enter its date under “Last audit” and save. The next one is then planned a year later.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Supplier", "Last audit", "Planned audit", "Status", ""].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE).map((s) => {
              const form = `audit-${s.id}`;
              return (
                <tr key={`${s.id}-${isoDate(s.lastAuditDate)}-${isoDate(s.plannedAuditDate)}`}>
                  <td className="px-4 py-2"><Link href={`/suppliers/${s.id}`} className="font-medium text-blue-700 hover:underline">{s.name}</Link> <span className="text-xs text-slate-400">{s.number}</span></td>
                  <td className="px-4 py-2"><DateInput form={form} name="last" max={isoDate(now)} defaultValue={isoDate(s.lastAuditDate)} aria-label={`Last audit of ${s.name}`} className={input} /></td>
                  <td className="px-4 py-2"><DateInput form={form} name="planned" defaultValue={isoDate(s.plannedAuditDate)} aria-label={`Planned audit of ${s.name}`} className={input} /></td>
                  <td className="whitespace-nowrap px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${AUDIT_STYLE[s.state]}`}>{AUDIT_LABEL[s.state]}</span></td>
                  <td className="px-4 py-2">
                    <form id={form} action={saveAudit} className="flex gap-2">
                      <input type="hidden" name="id" value={s.id} /><input type="hidden" name="back" value={params()} />
                      <SubmitButton name="op" value="save" className={secondary}>Save</SubmitButton>
                      {s.plannedAuditDate && <SubmitButton name="op" value="remove" title="This supplier needs no audit" className="text-sm text-red-600 hover:underline">Remove</SubmitButton>}
                    </form>
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">No suppliers found.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && <div className="flex justify-end gap-3 text-sm">{pageNo > 1 && <Link href={`/evaluations/audits?${params({ page: String(pageNo - 1) })}`} className="text-blue-700 hover:underline">Previous</Link>}<span className="text-slate-600">Page {pageNo} of {pages}</span>{pageNo < pages && <Link href={`/evaluations/audits?${params({ page: String(pageNo + 1) })}`} className="text-blue-700 hover:underline">Next</Link>}</div>}
    </div>
  );
}
