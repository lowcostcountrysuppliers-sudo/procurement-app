import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { formatDate, formatMoney } from "@/lib/po";
import { canManageEvaluations, encodeScorer, getCriteria, poFacts, resolveScorer, scorerOptions } from "@/lib/evaluations";
import { parsePeriod, periodOptions } from "@/lib/evaluation-shared";
import { StartForm } from "./start-form";

export default async function NewEvaluationPage({ searchParams }: { searchParams: Promise<{ kind?: string; period?: string; supplier?: string }> }) {
  const user = await requireUser();
  if (!canManageEvaluations(user)) redirect("/evaluations");
  const sp = await searchParams;
  const kind = sp.kind === "quarter" ? "quarter" : "year";
  const { options, suggested } = periodOptions(kind, today());
  const period = parsePeriod(sp.period && options.includes(sp.period) ? sp.period : suggested)!;
  const [criteria, people, suppliers, facts] = await Promise.all([
    getCriteria(user.tenantId), scorerOptions(user.tenantId),
    db.supplier.findMany({ where: { tenantId: user.tenantId, status: { not: "ARCHIVED" } }, orderBy: { name: "asc" }, select: { id: true, name: true, number: true, evaluations: { where: { period: period.label }, select: { id: true } } } }),
    poFacts(user, [], period.from, period.to),
  ]);
  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/evaluations?tab=all" className="text-sm text-blue-700 hover:underline">← Vendor evaluation</Link>
      <h1 className="text-2xl font-semibold text-slate-900">Start a supplier evaluation</h1>
      <StartForm
        key={period.label}
        kind={kind} period={period.label} periods={options} onlySupplier={sp.supplier ?? ""}
        minDate={formatDate(today())} deadline={formatDate(new Date(today().getTime() + 14 * 86_400_000))}
        criteria={criteria.map((c) => ({ id: c.id, name: c.name, weight: c.weight, scorer: encodeScorer(resolveScorer(c, people, user.id)), emptyDepartment: c.departmentName && !people.departments.find((d) => d.name === c.departmentName)?.members ? c.departmentName : "" }))}
        people={people.people.map((p) => ({ id: p.id, name: p.name }))} departments={people.departments.filter((d) => d.members)}
        suppliers={suppliers.map((s) => {
          const f = facts.get(s.id);
          return { id: s.id, name: s.name, number: s.number, orders: f?.count ?? 0, amount: f ? [...f.totals].map(([c, v]) => formatMoney(v, c)).join(" + ") : "", started: s.evaluations.length > 0 };
        })}
      />
    </div>
  );
}
