"use client";

import { useActionState } from "react";
import { STARTS_OFF, SWITCHES } from "@/lib/modules";
import { inviteCustomer } from "./actions";

const input = "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm";

export function InviteForm({ lengths }: { lengths: readonly number[] }) {
  const [state, action, pending] = useActionState(inviteCustomer, undefined);
  const v = state?.values;
  return (
    <form key={JSON.stringify(v ?? {})} action={action} aria-busy={pending} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm">
      <div className="grid gap-4 sm:grid-cols-3">
        <label>Company<input name="companyName" required minLength={2} maxLength={150} defaultValue={v?.companyName} className={input} /></label>
        <label>Email<input name="email" type="email" required defaultValue={v?.email} className={input} /></label>
        <label>Free trial<select name="trialDays" defaultValue={v?.trialDays ?? "30"} className={input}>{lengths.map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
      </div>
      <fieldset>
        <legend className="font-semibold text-slate-900">Modules in the trial</legend>
        <p className="mt-1 text-xs text-slate-500">Supplier Master is always included. Xero and QuickBooks start switched off. You can change this later on the customer&apos;s page.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {SWITCHES.map((m) => (
            <label key={m.key} className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
              <input type="checkbox" name={`module_${m.key}`} defaultChecked={v ? !v.off.includes(m.key) : !STARTS_OFF.includes(m.key)} className="mt-0.5 h-4 w-4" />
              <span><span className="font-medium text-slate-900">{m.name}</span><span className="block text-xs text-slate-500">{m.text}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">{state.error}</p>}
      <button disabled={pending} className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60">{pending ? "Sending…" : "Send invitation"}</button>
    </form>
  );
}
