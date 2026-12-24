"use client";

import { useState } from "react";

type Opt = { value: string; label: string };
type Step = { approverType: "ROLE" | "USER" | "MANAGER"; roleId: string; userId: string; mode: "ANY" | "ALL" };
export type RuleValue = {
  id?: string; name: string; minAmount: string; maxAmount: string; categoryId: string; departmentId: string; isActive: boolean; steps: Step[];
};

const ic = "rounded-md border border-slate-300 px-2 py-1.5 text-sm";

export function RuleForm({ action, value, companyId, docType, currency, roles, users, categories, departments, onDelete }: {
  action: (fd: FormData) => void; value: RuleValue; companyId: string; docType: string; currency: string;
  roles: Opt[]; users: Opt[]; categories: Opt[]; departments: Opt[]; onDelete?: (fd: FormData) => void;
}) {
  const [steps, setSteps] = useState<Step[]>(value.steps.length ? value.steps : [{ approverType: docType === "EXPENSE" ? "MANAGER" : "ROLE", roleId: "", userId: "", mode: "ANY" }]);
  const setStep = (i: number, patch: Partial<Step>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <form action={action} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
      {value.id && <input type="hidden" name="id" value={value.id} />}
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="docType" value={docType} />
      <input type="hidden" name="steps" value={JSON.stringify(steps)} />
      <div className="flex flex-wrap items-center gap-2">
        <input name="name" defaultValue={value.name} required placeholder="Rule name, e.g. Over 1,000" aria-label="Rule name" className={`${ic} w-56 font-medium`} />
        {value.id && <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={value.isActive} /> Active</label>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-slate-700">
        <span>Applies when the {docType === "EXPENSE" ? "claim or trip total" : "net amount"} is above</span>
        <input name="minAmount" type="number" min={0} step="0.01" defaultValue={value.minAmount === "0" ? "" : value.minAmount} placeholder="0" aria-label="Above amount" className={`${ic} w-28`} />
        <span>{currency}, up to</span>
        <input name="maxAmount" type="number" min={0} step="0.01" defaultValue={value.maxAmount} placeholder="no limit" aria-label="Up to amount" className={`${ic} w-28`} />
        <span>{currency}</span>
        {docType === "CONTRACT" && <span className="w-full text-xs text-slate-400">Every contract needs approval, so you can leave the amounts empty to cover all contracts.</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-slate-700">
        <span>Only for category</span>
        <select name="categoryId" defaultValue={value.categoryId} aria-label="Category" className={ic}><option value="">Any category</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
        <span>and department</span>
        <select name="departmentId" defaultValue={value.departmentId} aria-label="Department" className={ic}><option value="">Any department</option>{departments.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
      </div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 rounded-md bg-slate-50 px-3 py-2">
            <span className="w-14 font-medium text-slate-600">Step {i + 1}</span>
            <select value={s.approverType} onChange={(e) => setStep(i, { approverType: e.target.value as Step["approverType"] })} aria-label={`Step ${i + 1} approver type`} className={ic}>
              <option value="ROLE">Role</option><option value="USER">Person</option>{docType === "EXPENSE" && <option value="MANAGER">Own manager</option>}
            </select>
            {s.approverType === "MANAGER" ? <span className="text-slate-600">The manager chosen for each person under Settings → Users</span> : s.approverType === "ROLE" ? (
              <>
                <select value={s.roleId} onChange={(e) => setStep(i, { roleId: e.target.value })} aria-label={`Step ${i + 1} role`} className={ic}>
                  <option value="">Choose role…</option>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
                <select value={s.mode} onChange={(e) => setStep(i, { mode: e.target.value as Step["mode"] })} aria-label={`Step ${i + 1} mode`} className={ic}>
                  <option value="ANY">any one of them approves</option><option value="ALL">all of them must approve</option>
                </select>
              </>
            ) : (
              <select value={s.userId} onChange={(e) => setStep(i, { userId: e.target.value })} aria-label={`Step ${i + 1} person`} className={ic}>
                <option value="">Choose person…</option>{users.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            )}
            {i > 0 && <button type="button" title="Move up" aria-label={`Move step ${i + 1} up`} onClick={() => setSteps((x) => { const y = [...x]; [y[i - 1], y[i]] = [y[i], y[i - 1]]; return y; })} className="rounded border border-slate-300 px-1.5 text-xs text-slate-600 hover:bg-slate-50">↑</button>}
            {i < steps.length - 1 && <button type="button" title="Move down" aria-label={`Move step ${i + 1} down`} onClick={() => setSteps((x) => { const y = [...x]; [y[i], y[i + 1]] = [y[i + 1], y[i]]; return y; })} className="rounded border border-slate-300 px-1.5 text-xs text-slate-600 hover:bg-slate-50">↓</button>}
            {steps.length > 1 && <button type="button" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))} className="text-xs text-red-600 hover:underline">Remove</button>}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setSteps((x) => [...x, { approverType: "ROLE", roleId: "", userId: "", mode: "ANY" }])} className="text-blue-700 hover:underline">+ Add step</button>
        <button className="ml-auto rounded-md bg-blue-700 px-3 py-1.5 font-medium text-white hover:bg-blue-800">Save rule</button>
        {onDelete && value.id && <button formAction={onDelete} formNoValidate className="rounded-md px-3 py-1.5 text-red-600 hover:bg-red-50">Delete</button>}
      </div>
    </form>
  );
}
