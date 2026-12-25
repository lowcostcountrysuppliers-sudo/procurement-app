"use client";

import { useState } from "react";
import { DateInput } from "@/components/date-input";
import { useFormAction } from "@/components/use-form-action";
import { sendQuestionnaire } from "../actions";

type Props = { questionnaires: { id: string; name: string }[]; suppliers: { id: string; name: string; to: { email: string; name: string } }[]; supplierId: string; minDate: string; deadline: string };
const ic = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal";

export function SendForm({ questionnaires, suppliers, supplierId, minDate, deadline }: Props) {
  const { state, onSubmit, pending } = useFormAction(sendQuestionnaire, {});
  const first = suppliers.find((s) => s.id === supplierId);
  const [id, setId] = useState(first?.id ?? "");
  const [to, setTo] = useState(first?.to ?? { email: "", name: "" });
  return (
    <form onSubmit={onSubmit} className="grid items-end gap-3 rounded-xl border border-slate-200 bg-white p-5 text-sm font-medium text-slate-700 sm:grid-cols-2 lg:grid-cols-3">
      <div className="font-normal sm:col-span-2 lg:col-span-3"><h2 className="font-semibold text-slate-900">Send a questionnaire</h2><p className="text-slate-600">The supplier gets a link by email and answers without an account.</p></div>
      <label>Supplier<select name="supplierId" required value={id} onChange={(e) => { setId(e.target.value); setTo(suppliers.find((s) => s.id === e.target.value)?.to ?? { email: "", name: "" }); }} className={ic}><option value="">Choose a supplier…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Questionnaire<select name="questionnaireId" required className={ic}>{questionnaires.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select></label>
      <label>Answer by<DateInput name="deadline" required min={minDate} defaultValue={deadline} className={ic} /></label>
      <label>Contact name<input name="name" value={to.name} onChange={(e) => setTo({ ...to, name: e.target.value })} className={ic} /></label>
      <label>Email address<input name="email" type="email" required value={to.email} onChange={(e) => setTo({ ...to, email: e.target.value })} className={ic} /></label>
      <button disabled={pending} className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800 disabled:opacity-50">{pending ? "Sending…" : "Send questionnaire"}</button>
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 font-normal text-red-700 sm:col-span-2 lg:col-span-3">{state.error}</p>}
    </form>
  );
}
