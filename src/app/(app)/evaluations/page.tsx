import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { formatDate } from "@/lib/po";
import { canManageEvaluations, canViewEvaluations, evaluationWhere, myPendingWhere } from "@/lib/evaluations";
import { TONE_TEXT, scoreTone } from "@/lib/evaluation-shared";
import { listQuery } from "./list";
import { EvaluationHeader, Notice, input, primary, secondary } from "./ui";

const PAGE_SIZE = 50;

export default async function EvaluationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!(await canViewEvaluations(user))) return <p className="text-slate-600">There are no supplier evaluations for you.</p>;
  const manage = canManageEvaluations(user);
  const sp = await searchParams;
  const mineCount = await db.supplierEvaluation.count({ where: await myPendingWhere(user) });
  const tab = sp.tab === "mine" || (!sp.tab && mineCount > 0) ? "mine" : "all";
  const { q = "", status = "", period = "", sort = "deadline" } = sp;
  const pageNo = Math.max(1, Number(sp.page) || 1);
  const { where, orderBy } = await listQuery(user, { tab, q, status, period, sort });
  const [rows, total, periods] = await Promise.all([
    db.supplierEvaluation.findMany({ where, orderBy, skip: (pageNo - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { supplier: { select: { name: true } }, scores: { select: { submittedAt: true } } } }),
    db.supplierEvaluation.count({ where }),
    db.supplierEvaluation.findMany({ where: await evaluationWhere(user), distinct: ["period"], select: { period: true, periodTo: true }, orderBy: { periodTo: "desc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (extra: Record<string, string>) => `/evaluations?${new URLSearchParams({ tab, q, status, period, sort, ...extra })}`;
  const tabCls = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm ${on ? "bg-white font-medium text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`;
  const now = today();
  const heads: [string, string][] = [["Supplier", "supplier"], ["Period", "period"], ["Deadline", "deadline"], ["Score", sort === "best" ? "score" : "best"], ["Status", "status"]];

  return (
    <div className="max-w-6xl space-y-5">
      <EvaluationHeader active="scores">
        <a href={`/evaluations/export?${new URLSearchParams({ tab, q, status, period, sort })}`} className={secondary}>Export Excel</a>
        {manage && <Link href="/evaluations/new" className={primary}>+ Start evaluation</Link>}
      </EvaluationHeader>
      <Notice msg={sp.msg} error={sp.error} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl bg-slate-200/70 p-1">
          <Link href="/evaluations?tab=mine" className={tabCls(tab === "mine")}>Pending my evaluation{mineCount ? <span className="ml-2 rounded-full bg-amber-500 px-1.5 text-xs text-white">{mineCount}</span> : null}</Link>
          <Link href="/evaluations?tab=all" className={tabCls(tab === "all")}>All evaluations</Link>
        </div>
        <form className="flex flex-wrap gap-2">
          <input type="hidden" name="tab" value={tab} /><input type="hidden" name="sort" value={sort} />
          <input name="q" defaultValue={q} placeholder="Search supplier or period…" aria-label="Search" className={input} />
          <select name="period" defaultValue={period} aria-label="Period" className={input}><option value="">All periods</option>{periods.map((p) => <option key={p.period}>{p.period}</option>)}</select>
          {tab === "all" && <select name="status" defaultValue={status} aria-label="Status" className={input}><option value="">All statuses</option><option value="PENDING">Pending</option><option value="SUBMITTED">Submitted</option></select>}
          <button className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white">Search</button>
        </form>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>{heads.map(([h, s]) => <th key={h} className="px-4 py-3 font-medium"><Link href={link({ sort: s })} className="hover:text-slate-900 hover:underline">{h}{sort === s || (h === "Score" && (sort === "score" || sort === "best")) ? " ↕" : ""}</Link></th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((e) => {
              const done = e.scores.filter((s) => s.submittedAt).length;
              const late = e.status === "PENDING" && e.deadline < now;
              return (
                <tr key={e.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3"><Link href={`/evaluations/${e.id}`} className="font-medium text-blue-700 hover:underline">{e.supplier.name}</Link></td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700">{e.period}</td>
                  <td className={`whitespace-nowrap px-4 py-3 ${late ? "font-medium text-red-700" : "text-slate-700"}`}>{formatDate(e.deadline)}{late && " · late"}</td>
                  <td className={`whitespace-nowrap px-4 py-3 font-semibold tabular-nums ${TONE_TEXT[scoreTone(e.total == null ? null : Number(e.total), Number(e.greenFrom), Number(e.amberFrom))]}`}>{e.total == null ? "–" : `${Number(e.total)} / 10`}</td>
                  <td className="whitespace-nowrap px-4 py-3">{e.status === "SUBMITTED" ? <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">Submitted</span> : <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Pending · {done} of {e.scores.length} scores</span>}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">{q || status || period ? "Nothing matches your search." : tab === "mine" ? "✓ You have nothing to score right now." : "No evaluations yet. Click “Start evaluation” to begin."}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && <div className="flex justify-end gap-3 text-sm">{pageNo > 1 && <Link href={link({ page: String(pageNo - 1) })} className="text-blue-700 hover:underline">Previous</Link>}<span className="text-slate-600">Page {pageNo} of {pages}</span>{pageNo < pages && <Link href={link({ page: String(pageNo + 1) })} className="text-blue-700 hover:underline">Next</Link>}</div>}
    </div>
  );
}
