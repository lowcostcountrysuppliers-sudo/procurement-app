"use client";

import { DateInput } from "@/components/date-input";
import { useFormAction } from "@/components/use-form-action";
import { askBuyer } from "../requests/actions";

const field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900";
export function AskForm({ today }: { today: string }) {
  const { state, onSubmit, pending } = useFormAction(askBuyer, {});
  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm font-medium text-slate-700">
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 font-normal text-red-700">{state.error}</p>}
      <label className="block">What do you need, and how many?<textarea name="question" required rows={5} maxLength={1000} placeholder="For example: 2 standing desks, 160 x 80 cm, for the new office. A link to a similar product helps." className={field} /></label>
      <label className="block max-w-52">Needed by (optional)<DateInput name="neededBy" min={today} className={field} /></label>
      <button disabled={pending} className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{pending ? "Sending…" : "Send to the buyer"}</button>
    </form>
  );
}
