import { ensureDefaultDepartments } from "@/lib/departments";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildChain, ensureBuiltInRoles } from "@/lib/approvals";
import { deleteRule, saveRule } from "../actions";
import { docTypesOn } from "@/lib/modules";
import { SettingsHeader } from "../ui";
import { RuleForm } from "./rule-form";

const TYPES = [
  { key: "PURCHASE_ORDER", label: "Purchase orders", live: true },
  { key: "CONTRACT", label: "Contracts", live: true },
  { key: "EXPENSE", label: "Expenses and trips", live: true },
] as const;

export default async function ApprovalSettingsPage({ searchParams }: { searchParams: Promise<{ type?: string; company?: string; test?: string; error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  await ensureBuiltInRoles(user.tenantId);
  const sp = await searchParams;
  const types = TYPES.filter((t) => docTypesOn(user.tenant).includes(t.key));
  const type = types.find((t) => t.key === sp.type) ?? types[0];
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const companies = await db.company.findMany({ where: { id: { in: companyIds } }, orderBy: { name: "asc" } });
  const company = companies.find((c) => c.id === sp.company) ?? companies[0];
  if (company) await ensureDefaultDepartments(user.tenantId, [company.id]);
  const [rules, roles, members, categories, departments] = await Promise.all([
    db.approvalRule.findMany({ where: { companyId: company.id, docType: type.key }, include: { steps: { orderBy: { stepNo: "asc" } } }, orderBy: [{ minAmount: "asc" }, { name: "asc" }] }),
    db.role.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    db.membership.findMany({ where: { companyId: company.id, user: { isActive: true } }, include: { user: true } }),
    db.category.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { code: "asc" } }),
    db.department.findMany({ where: { companyId: company.id }, orderBy: { name: "asc" } }),
  ]);
  const opts = {
    roles: roles.filter((r) => !["requester", "viewer"].includes(r.key)).map((r) => {
      const n = new Set(members.filter((m) => m.roleId === r.id).map((m) => m.userId)).size;
      return { value: r.id, label: `${r.name} (${n ? `${n} user${n === 1 ? "" : "s"}` : "nobody yet"})` };
    }),
    users: [...new Map(members.map((m) => [m.userId, { value: m.userId, label: m.user.name }])).values()],
    categories: categories.map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })),
    departments: departments.map((d) => ({ value: d.id, label: d.name })),
  };
  const test = sp.test ? Number(sp.test) : null;
  const chain = test !== null && Number.isFinite(test)
    ? type.key === "PURCHASE_ORDER" && test <= Number(company.poApprovalLimit) ? [] : await buildChain({ companyId: company.id, docType: type.key, amount: test, categoryIds: [], departmentId: null })
    : null;
  const qs = (extra: Record<string, string>) => `/settings/approvals?${new URLSearchParams({ type: type.key, company: company.id, ...extra })}`;

  return (
    <div className="max-w-4xl space-y-5">
      <SettingsHeader title="Approval workflows" intro="Rules add approvers by amount. When a document is above several amounts, all matching rules apply in order, e.g. above 250: Manager; above 1,000: Manager then Director." error={sp.error} saved={sp.saved} />
      <div className="flex flex-wrap gap-2">
        {types.map((t) => (
          <Link key={t.key} href={`/settings/approvals?type=${t.key}&company=${company.id}`}
            className={`rounded-full px-3 py-1.5 text-sm ${t.key === type.key ? "bg-blue-700 text-white" : "border border-slate-300 bg-white text-slate-700"}`}>{t.label}</Link>
        ))}
      </div>
      {!type.live && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">The {type.label.toLowerCase()} module is not built yet. You can prepare its rules now; they will be used when it goes live.</p>}

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        {type.key === "CONTRACT"
          ? <p><b>Every contract needs approval</b>, whatever its value. The amount used is the contract&apos;s total value (or its annual value if no total is given), in {company.currencyCode}. Leave the amounts and category empty for a rule that covers all contracts.</p>
          : type.key === "EXPENSE"
          ? <p><b>Expense claims and trips need approval</b> before they are paid. The amount used is the total of the claim or the estimate of the trip, in {company.currencyCode}. Finance decides in Expenses → Settings if small claims without warnings need no approval, and which trips need one. Nobody approves their own expenses while a colleague can do it.</p>
          : <p><b>No approval needed</b> at or below <b>{company.currencyCode} {Number(company.poApprovalLimit).toLocaleString("en-GB")}</b> net. <Link href={`/settings/company?company=${company.id}`} className="text-blue-700 hover:underline">Change limit</Link></p>}
        <p className="mt-1 text-slate-500">{type.key === "EXPENSE" ? "With no matching rule, the person's own manager approves first, then Finance. Claims of a Manager or Director go to Finance only. Without an own manager, the Company admin takes the first step." : "Above the limit with no matching rule, any user who can approve (Company admin, Manager, Director, Approver) decides."} If a step&apos;s role has nobody yet, the Company admin decides that step. Add people under <Link href="/settings/users" className="text-blue-700 hover:underline">Settings → Users</Link>.</p>
        <form className="mt-3 flex flex-wrap items-center gap-2">
          <input type="hidden" name="type" value={type.key} /><input type="hidden" name="company" value={company.id} />
          <span>Test an amount:</span>
          <input name="test" type="number" min={0} defaultValue={sp.test} className="w-32 rounded-md border border-slate-300 px-2 py-1.5" />
          <button className="rounded-md border border-slate-300 px-3 py-1.5">Show approvers</button>
          {chain && <span className="text-slate-700">{chain.length ? chain.map((c) => `Step ${c.stepNo}: ${c.label}`).join("  →  ") : "No approval needed"}</span>}
        </form>
      </section>

      {rules.map((r) => (
        <RuleForm key={r.id + r.updatedAt.toISOString()} action={saveRule} onDelete={deleteRule} companyId={company.id} docType={type.key} currency={company.currencyCode} {...opts}
          value={{
            id: r.id, name: r.name, minAmount: String(Number(r.minAmount)), maxAmount: r.maxAmount === null ? "" : String(Number(r.maxAmount)),
            categoryId: r.categoryId ?? "", departmentId: r.departmentId ?? "", isActive: r.isActive,
            steps: r.steps.map((s) => ({ approverType: s.approverType, roleId: s.roleId ?? "", userId: s.userId ?? "", mode: s.mode })),
          }} />
      ))}
      <h2 className="pt-2 font-semibold text-slate-900">{rules.length ? "Add another rule" : "Add your first rule"}</h2>
      <RuleForm key={`new${rules.length}`} action={saveRule} companyId={company.id} docType={type.key} currency={company.currencyCode} {...opts}
        value={{ name: "", minAmount: type.key === "PURCHASE_ORDER" ? String(Number(company.poApprovalLimit)) : "", maxAmount: "", categoryId: "", departmentId: "", isActive: true, steps: [] }} />
      {companies.length > 1 && <p className="text-sm text-slate-500">Company: {companies.map((c) => <Link key={c.id} href={qs({ company: c.id })} className="mr-2 text-blue-700 hover:underline">{c.name}</Link>)}</p>}
    </div>
  );
}
