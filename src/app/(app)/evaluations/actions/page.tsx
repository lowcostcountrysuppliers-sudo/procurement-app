import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageEvaluations, canViewEvaluations } from "@/lib/evaluations";
import { ActionItem } from "../action-item";
import { EvaluationHeader, Notice, card } from "../ui";

export default async function ActionsPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser();
  if (!(await canViewEvaluations(user))) return <p className="text-slate-600">There are no improvement actions for you.</p>;
  const manage = canManageEvaluations(user);
  const sp = await searchParams;
  const base = { tenantId: user.tenantId, ...(manage ? {} : { ownerId: user.id }) };
  const include = { supplier: { select: { name: true } }, owner: { select: { name: true } } };
  const [open, done] = await Promise.all([
    db.improvementAction.findMany({ where: { ...base, doneAt: null }, include, orderBy: { dueDate: "asc" }, take: 200 }),
    db.improvementAction.findMany({ where: { ...base, doneAt: { not: null } }, include, orderBy: { doneAt: "desc" }, take: 50 }),
  ]);
  const list = (rows: typeof open) => rows.map((a) => <ActionItem key={a.id} action={{ ...a, ownerName: a.owner.name }} supplier={{ name: a.supplier.name, href: manage && a.evaluationId ? `/evaluations/${a.evaluationId}` : undefined }} canClose canDelete={manage} from="/evaluations/actions" />);
  return (
    <div className="max-w-6xl space-y-5">
      <EvaluationHeader active="actions" />
      <Notice msg={sp.msg} error={sp.error} />
      <section className={card}>
        <h2 className="font-semibold text-slate-900">Open ({open.length})</h2>
        {open.length ? <ul className="divide-y divide-slate-100">{list(open)}</ul> : <p className="mt-2 text-sm text-slate-500">✓ No open actions. {manage && "You add one on the page of a finished evaluation."}</p>}
      </section>
      {done.length > 0 && <section className={card}><h2 className="font-semibold text-slate-900">Done</h2><ul className="divide-y divide-slate-100">{list(done)}</ul></section>}
    </div>
  );
}
