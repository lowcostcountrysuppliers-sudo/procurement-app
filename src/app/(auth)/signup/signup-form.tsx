"use client";

import { useActionState } from "react";
import { signup } from "../actions";
import { Field, buttonClass } from "../ui";
import { COUNTRIES, CURRENCIES } from "@/lib/reference-data";

export function SignupForm({ invitation }: { invitation?: { token: string; email: string; companyName: string } }) {
  const [state, action, pending] = useActionState(signup, undefined);
  const v = state?.values;
  return (
    <form action={action} className="space-y-4" key={JSON.stringify(state?.values ?? {})}>
      {invitation && <input type="hidden" name="invite" value={invitation.token} />}
      <Field label="Your name" name="name" defaultValue={v?.name} autoComplete="name" required />
      <Field label="Work email" name="email" defaultValue={v?.email ?? invitation?.email} readOnly={!!invitation} type="email" autoComplete="email" required />
      <Field label="Password (at least 10 characters)" name="password" type="password" autoComplete="new-password" minLength={10} required />
      <Field label="Company name" name="companyName" defaultValue={v?.companyName ?? invitation?.companyName} autoComplete="organization" required />
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Country</span>
        <select name="country" defaultValue={v?.country ?? "GB"} className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900">
          {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Main currency</span>
        <select name="currency" defaultValue={v?.currency ?? ""} className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900">
          <option value="">Same as the country (e.g. TRY for Türkiye)</option>
          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} – {c.name}</option>)}
        </select>
        <span className="mt-1 block text-xs text-slate-500">You can change it later in Settings → Company.</span>
      </label>
      <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">You will be the <b>company admin</b>: you manage the settings, add your colleagues and choose what each of them can do.</p>
      {state?.error && <p className="text-sm text-red-700" role="alert">{state.error}</p>}
      <button className={buttonClass} disabled={pending}>{pending ? "Creating account…" : "Create account"}</button>
    </form>
  );
}
