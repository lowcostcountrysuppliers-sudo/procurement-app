import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

export default async function DashboardPage() {
  const user = await requireUser();
  const companies = user.memberships.map((m) => m.company);
  const taxCodes = await db.taxCode.count({ where: { tenantId: user.tenantId } });
  const recent = await db.auditLog.findMany({
    where: { tenantId: user.tenantId },
    orderBy: { createdAt: "desc" },
    take: 5,
  });

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Welcome, {user.name.split(" ")[0]}</h1>
        <p className="text-slate-600">Your workspace is ready. Modules will appear in the menu as they are built.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Companies" value={String(new Set(companies.map((c) => c.id)).size)} />
        <Stat label="Your roles" value={[...new Set(user.memberships.map((m) => m.role.name))].join(", ")} />
        <Stat label="Tax codes" value={String(taxCodes)} />
      </div>
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Recent activity</h2>
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {recent.map((r) => (
            <li key={r.id} className="flex justify-between py-2">
              <span className="text-slate-700">{r.action}</span>
              <span className="text-slate-500">{r.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}
