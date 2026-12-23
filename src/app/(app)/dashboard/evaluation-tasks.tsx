import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { formatDate } from "@/lib/po";
import { canManageEvaluations, canViewEvaluations, myPendingWhere } from "@/lib/evaluations";

// Dashboard block: suppliers this user has to score, their improvement actions, and audits that are due.
export async function EvaluationTasks({ user }: { user: CurrentUser }) {
  if (!(await canViewEvaluations(user))) return null;
  const now = today(), manage = canManageEvaluations(user);
  const soon = new Date(now.getTime() + (user.tenant.auditReminderDays || 30) * 86_400_000);
  const pendingWhere = await myPendingWhere(user), audit = { tenantId: user.tenantId, status: { not: "ARCHIVED" as const } };
  const [mine, mineCount, actions, overdue, dueSoon] = await Promise.all([
    db.supplierEvaluation.findMany({ where: pendingWhere, include: { supplier: { select: { name: true } } }, orderBy: { deadline: "asc" }, take: 5 }),
    db.supplierEvaluation.count({ where: pendingWhere }),
    db.improvementAction.findMany({ where: { tenantId: user.tenantId, ownerId: user.id, doneAt: null }, include: { supplier: { select: { name: true } } }, orderBy: { dueDate: "asc" }, take: 5 }),
    manage ? db.supplier.count({ where: { ...audit, plannedAuditDate: { lt: now } } }) : 0,
    manage ? db.supplier.count({ where: { ...audit, plannedAuditDate: { gte: now, lte: soon } } }) : 0,
  ]);
  if (!mineCount && !actions.length && !overdue && !dueSoon) return null;
  const date = (d: Date) => <span className={`text-xs ${d < now ? "font-medium text-red-700" : "text-slate-500"}`}>{d < now ? "late, " : ""}by {formatDate(d)}</span>;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold text-slate-900">Vendor evaluation</h2><Link href="/evaluations" className="text-xs font-medium text-orange-600 hover:underline">See all</Link></div>
      <ul className="divide-y divide-slate-100 text-sm">
        {mine.map((e) => <li key={e.id} className="flex items-center gap-3 py-2.5"><span className="w-20 shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-center text-xs text-amber-700">Score</span><Link href={`/evaluations/${e.id}`} className="flex-1 truncate font-medium text-blue-700 hover:underline">{e.supplier.name} · {e.period}</Link>{date(e.deadline)}</li>)}
        {mineCount > mine.length && <li className="py-2.5"><Link href="/evaluations?tab=mine" className="text-blue-700 hover:underline">{mineCount - mine.length} more to score</Link></li>}
        {actions.map((a) => <li key={a.id} className="flex items-center gap-3 py-2.5"><span className="w-20 shrink-0 rounded-md bg-indigo-50 px-1.5 py-0.5 text-center text-xs text-indigo-700">Action</span><Link href="/evaluations/actions" className="flex-1 truncate font-medium text-blue-700 hover:underline">{a.supplier.name}: {a.description}</Link>{date(a.dueDate)}</li>)}
        {overdue + dueSoon > 0 && <li className="flex items-center gap-3 py-2.5"><span className="w-20 shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-center text-xs text-slate-600">Audits</span>
          {overdue > 0 && <Link href="/evaluations/audits?state=overdue" className="font-medium text-red-700 hover:underline">{overdue} overdue</Link>}{dueSoon > 0 && <Link href="/evaluations/audits?state=soon" className="font-medium text-amber-700 hover:underline">{dueSoon} due soon</Link>}</li>}
      </ul>
    </section>
  );
}
