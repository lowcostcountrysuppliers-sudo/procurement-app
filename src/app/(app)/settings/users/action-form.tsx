"use client";

import { useActionState, useState } from "react";
import type { UserFormState } from "../actions";

// A form whose result (an error, or a temporary password shown once) appears under it.
export function ActionForm({ action, className, children }: {
  action: (prev: UserFormState, fd: FormData) => Promise<UserFormState>; className?: string; children: React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [copied, setCopied] = useState(false);
  return (
    <form action={formAction} className={className} aria-busy={pending}>
      {children}
      {state.error && <p className="basis-full rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-3">{state.error}</p>}
      {state.message && !state.password && <p className="basis-full rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 sm:col-span-3">{state.message}</p>}
      {state.password && (
        <div className="basis-full rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 sm:col-span-3">
          {state.message}{" "}
          <code className="rounded bg-white px-2 py-0.5 font-mono text-slate-900">{state.password}</code>{" "}
          <button type="button" onClick={() => navigator.clipboard.writeText(state.password!).then(() => setCopied(true))} className="text-blue-700 underline">{copied ? "Copied" : "Copy"}</button>
          <span className="block text-xs text-green-700">It is shown only now. They can change it under My account.</span>
        </div>
      )}
    </form>
  );
}
