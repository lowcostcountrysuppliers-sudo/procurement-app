"use client";

import { startTransition, useActionState } from "react";
import { shrink } from "@/lib/shrink";
import type { State } from "./actions";

export const FILES = "image/*,application/pdf";
// A form that keeps what was typed when something is wrong. Phone photos are made smaller before they are sent.
export function SendForm({ action, className, children, buttons }: { action: (s: State, fd: FormData) => Promise<State>; className?: string; children: React.ReactNode; buttons: (busy: boolean) => React.ReactNode }) {
  const [state, send, busy] = useActionState(async (prev: State, fd: FormData) => {
    const small = new FormData();
    for (const [k, v] of fd.entries()) if (!(v instanceof File)) small.append(k, v); else if (v.size) small.append(k, await shrink(v));
    return action(prev, small);
  }, null);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => send(fd)); }} className={className}>
      {children}
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {buttons(busy)}
    </form>
  );
}
