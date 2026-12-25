import { DepartmentSelect } from "@/components/department-select";
import { ensureDefaultDepartments } from "@/lib/departments";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { ensureBuiltInRoles } from "@/lib/approvals";
import { moduleOn } from "@/lib/modules";
import { addUser, resetUserPassword, updateMembership } from "../actions";
import { ActionForm } from "./action-form";
import { SettingsHeader, cell, saveBtn } from "../ui";
import { formatDate } from "@/lib/dates";

const ROLE_HELP: Record<string, string> = {
  admin: "everything, including Settings", buyer: "suppliers and purchase orders", manager: "approves", director: "approves",
  legal: "approves contracts", finance: "invoices and expenses: check, payment, settings", warehouse: "receives goods, sees no prices", approver: "approves", requester: "raises requests", viewer: "read only",
};

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const admin = await requireUser();
  if (!hasPermission(admin, "admin.settings")) redirect("/dashboard");
  await ensureBuiltInRoles(admin.tenantId);
  const { error, saved } = await searchParams;
  const companyIds = [...new Set(admin.memberships.map((m) => m.companyId))];
  await ensureDefaultDepartments(admin.tenantId, companyIds);
  const [roles, members, companies, departments] = await Promise.all([
    db.role.findMany({ where: { tenantId: admin.tenantId }, orderBy: { name: "asc" } }),
    db.membership.findMany({ where: { companyId: { in: companyIds } }, include: { user: true, role: true, department: true, company: true }, orderBy: { user: { name: "asc" } } }),
    db.company.findMany({ where: { id: { in: companyIds } }, orderBy: { name: "asc" } }),
    db.department.findMany({ where: { companyId: { in: companyIds } }, orderBy: { name: "asc" } }),
  ]);
  const deptNames = [...new Set(departments.map((d) => d.name))].sort((a, b) => a.localeCompare(b));
  const suggested = randomBytes(9).toString("base64url");
  const roleOptions = roles.map((r) => <option key={r.id} value={r.id}>{r.name}{ROLE_HELP[r.key] ? ` – ${ROLE_HELP[r.key]}` : ""}</option>);

  // The own manager approves expenses and catalog requests; the employee number is for expenses.
  const withExpenses = moduleOn(admin.tenant, "expenses"), withManager = withExpenses || moduleOn(admin.tenant, "catalog");
  const people = [...new Map(members.filter((m) => m.user.isActive).map((m) => [m.userId, m.user.name])).entries()];

  return (
    <div className="max-w-5xl space-y-5">
      <SettingsHeader title="Users" intro="Add your colleagues and give each one a role. Approval workflows use these roles (e.g. Manager, Director, Legal)." error={error} saved={saved} />

      <ActionForm action={addUser} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-3">
        <h2 className="font-semibold text-slate-900 sm:col-span-3">Add a user</h2>
        {companies.length > 1
          ? <label>Company<select name="companyId" className={`${cell} mt-1 block w-full`}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          : <input type="hidden" name="companyId" value={companies[0]?.id} />}
        <label>Name<input name="name" required className={`${cell} mt-1 block w-full`} /></label>
        <label>Email<input name="email" type="email" required className={`${cell} mt-1 block w-full`} /></label>
        <label>Role<select name="roleId" required defaultValue={roles.find((r) => r.key === "buyer")?.id} className={`${cell} mt-1 block w-full`}>{roleOptions}</select></label>
        <label>Department<DepartmentSelect names={deptNames} className={`${cell} block w-full`} /></label>
        {withManager && <label>Own manager<select name="managerId" className={`${cell} mt-1 block w-full`}><option value="">Nobody</option>{people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
        {withExpenses && <label>Employee number (optional)<input name="employeeNumber" maxLength={40} className={`${cell} mt-1 block w-full`} /></label>}
        <label>Temporary password<input name="password" defaultValue={suggested} required minLength={10} className={`${cell} mt-1 block w-full font-mono`} /></label>
        <p className="text-xs text-slate-500 sm:col-span-2">We email the new user their login link and temporary password (if email is set up in Settings). It is also shown once after you click Add user, so you can send it yourself. Forgot it? Use <b>Reset password</b> below.</p>
        <button className={saveBtn}>Add user</button>
      </ActionForm>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {members.map((m) => (
          <form key={m.id} action={updateMembership} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 text-sm last:border-0">
            <input type="hidden" name="membershipId" value={m.id} />
            <div className="w-56">
              <p className="font-medium text-slate-900">{m.user.name}{m.userId === admin.id && " (you)"}</p>
              <p className="text-xs text-slate-500">{m.user.email}{companies.length > 1 && ` · ${m.company.name}`}</p>
            </div>
            <select name="roleId" defaultValue={m.roleId} aria-label="Role" className={`${cell} w-40`}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
            <DepartmentSelect names={deptNames} defaultValue={m.department?.name ?? ""} compact className={`${cell} w-40`} />
            {withManager && <select name="managerId" defaultValue={m.user.managerId ?? ""} aria-label="Own manager" title="Approves this person's catalog requests and expenses" className={`${cell} w-44`}><option value="">No own manager</option>{people.filter(([id]) => id !== m.userId).map(([id, name]) => <option key={id} value={id}>Manager: {name}</option>)}</select>}
            {withExpenses && <input name="employeeNumber" defaultValue={m.user.employeeNumber ?? ""} maxLength={40} aria-label="Employee number" placeholder="Employee no." title="For the export to your accounts" className={`${cell} w-28`} />}
            <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={m.user.isActive} /> Active</label>
            <span className="w-36 text-xs text-slate-500">{m.user.lastLoginAt ? `Last login ${formatDate(m.user.lastLoginAt)}` : "Never logged in"}</span>
            <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</button>
          </form>
        ))}
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">Reset a password</h2>
        <ActionForm action={resetUserPassword} className="mt-2 flex flex-wrap items-center gap-2">
          <select name="userId" aria-label="User" className={`${cell} min-w-64`}>
            {[...new Map(members.filter((m) => m.userId !== admin.id).map((m) => [m.userId, m.user])).values()].map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
          </select>
          <button className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Reset password</button>
        </ActionForm>
      </div>
    </div>
  );
}
