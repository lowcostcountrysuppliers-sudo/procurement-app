import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { canManageEvaluations } from "@/lib/evaluations";

export const input = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
export const primary = "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800";
export const secondary = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
export const card = "rounded-xl border border-slate-200 bg-white p-5";

export function Notice({ msg, error }: { msg?: string; error?: string }) {
  return (
    <>
      {msg && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{msg}</p>}
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </>
  );
}

const TABS = [
  { key: "scores", href: "/evaluations", label: "Evaluations" },
  { key: "audits", href: "/evaluations/audits", label: "Audit dates", manage: true },
  { key: "questionnaires", href: "/evaluations/questionnaires", label: "Questionnaires", manage: true },
  { key: "actions", href: "/evaluations/actions", label: "Improvement actions" },
];

export async function EvaluationHeader({ active, children }: { active: string; children?: React.ReactNode }) {
  const user = await getCurrentUser();
  const manage = !!user && canManageEvaluations(user);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Vendor evaluation</h1>
          <p className="text-sm text-slate-600">How well your suppliers perform, and when to audit them.</p>
        </div>
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.filter((t) => manage || !t.manage).map((t) => (
          <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${t.key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{t.label}</Link>
        ))}
      </nav>
    </div>
  );
}
