"use client";

import { useActionState } from "react";
import { login } from "../actions";
import { Field, buttonClass } from "../ui";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.values?.email} key={state?.values?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      {state?.error && <p className="text-sm text-red-700" role="alert">{state.error}</p>}
      <button className={buttonClass} disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
