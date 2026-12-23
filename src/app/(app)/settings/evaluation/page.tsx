import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { moduleOn } from "@/lib/modules";
import { encodeScorer, getCriteria, scorerOptions } from "@/lib/evaluations";
import { SettingsHeader } from "../ui";
import { CriteriaForm } from "./criteria-form";

export default async function EvaluationSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "evaluations")) redirect("/dashboard");
  const { saved } = await searchParams;
  const [criteria, people] = await Promise.all([getCriteria(user.tenantId), scorerOptions(user.tenantId)]);
  const t = user.tenant;
  return (
    <div className="max-w-4xl space-y-5">
      <SettingsHeader title="Vendor evaluation" intro="What suppliers are scored on, who gives the scores and when reminders go out. Changes apply to evaluations you start from now on." saved={saved && "the evaluation settings"} />
      <CriteriaForm
        rows={criteria.map((c) => ({ name: c.name, help: c.help ?? "", weight: String(c.weight), scorer: c.userId && !people.people.some((p) => p.id === c.userId) ? "" : encodeScorer(c) }))}
        people={people.people.map((p) => ({ id: p.id, name: p.name }))} departments={people.departments}
        limits={{ green: String(Number(t.evalGreenFrom)), amber: String(Number(t.evalAmberFrom)), evalReminderDays: String(t.evalReminderDays), auditReminderDays: String(t.auditReminderDays) }}
      />
    </div>
  );
}
