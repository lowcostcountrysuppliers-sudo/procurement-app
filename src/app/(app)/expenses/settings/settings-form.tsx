"use client";

import { useState } from "react";
import { useFormAction } from "@/components/use-form-action";
import { fullDate, paymentPlan, policyText, WEEKDAYS, type PayPolicy } from "@/lib/expense-rules";
import type { FormState } from "../actions";

type Value = PayPolicy & {
  distanceRate: string; distanceUnit: string; receiptFrom: string; noApprovalUpTo: string; tripApprovalAbove: string; advanceMax: string; oldReceiptDays: number; approverRemind: number; unsentRemind: number;
  allowOverLimit: boolean; aiReading: boolean; companyCards: boolean; tripApproval: boolean; advances: boolean;
};
const input = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
const card = "rounded-2xl border border-slate-200 bg-white p-5";

export function SettingsForm({ action, value, currency, aiReady }: { action: (p: FormState, fd: FormData) => Promise<FormState>; value: Value; currency: string; aiReady: boolean }) {
  const { state, onSubmit, pending } = useFormAction(action, {} as FormState);
  const [pay, setPay] = useState<PayPolicy>({ payMode: value.payMode, payDay: value.payDay, payCutoff: value.payCutoff, payWeekday: value.payWeekday, payAfterDays: value.payAfterDays });
  const [on, setOn] = useState({ tripApproval: value.tripApproval, advances: value.advances });
  const plan = paymentPlan(pay, new Date()), dayOption = (n: number) => <option key={n} value={n}>{n === 31 ? "last day" : `day ${n}`}</option>;
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  // Fields that are not shown keep their value.
  const keep = (names: (keyof PayPolicy)[]) => names.map((k) => <input key={k} type="hidden" name={k} value={pay[k]} />);
  return (
    <form onSubmit={onSubmit} className="space-y-5 text-sm">
      {state.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">{state.error}</p>}
      <section className={card}>
        <h2 className="font-semibold text-slate-900">When do people get their money?</h2>
        <p className="mt-1 text-slate-600">Everyone sees this date on their claims.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-slate-700">
          <select name="payMode" aria-label="Payment" value={pay.payMode} onChange={(e) => setPay({ ...pay, payMode: e.target.value as PayPolicy["payMode"] })} className={input}><option value="MONTHLY">Every month</option><option value="WEEKLY">Every week</option><option value="DAYS">Some days after the approval</option></select>
          {pay.payMode === "MONTHLY" && <>on<select name="payDay" aria-label="Payment day" value={pay.payDay} onChange={(e) => setPay({ ...pay, payDay: Number(e.target.value) })} className={input}>{days.map(dayOption)}</select>if approved by<select name="payCutoff" aria-label="Last day of approval" value={pay.payCutoff} onChange={(e) => setPay({ ...pay, payCutoff: Number(e.target.value) })} className={input}>{days.map(dayOption)}</select>{keep(["payWeekday", "payAfterDays"])}</>}
          {pay.payMode === "WEEKLY" && <>on<select name="payWeekday" aria-label="Weekday" value={pay.payWeekday} onChange={(e) => setPay({ ...pay, payWeekday: Number(e.target.value) })} className={input}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select>{keep(["payDay", "payCutoff", "payAfterDays"])}</>}
          {pay.payMode === "DAYS" && <><input name="payAfterDays" aria-label="Days after the approval" type="number" min={0} max={180} value={pay.payAfterDays} onChange={(e) => setPay({ ...pay, payAfterDays: Number(e.target.value) })} className={`${input} w-20`} />days after the approval{keep(["payDay", "payCutoff", "payWeekday"])}</>}
        </div>
        <p className="mt-3 rounded-md bg-blue-50 px-3 py-2 text-blue-900">{policyText(pay)} Example: approved today, paid on {fullDate(plan.pay)}.</p>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="font-semibold text-slate-900">Checks</h2>
        <Row title="Above a limit"><label className="flex items-center gap-2"><input type="checkbox" name="allowOverLimit" defaultChecked={value.allowOverLimit} />Allowed with a reason. The approver sees a warning. Without this tick, nobody can send more than the limit.</label></Row>
        <Row title="Receipt needed">from <input name="receiptFrom" aria-label="Receipt needed from" inputMode="decimal" defaultValue={value.receiptFrom} className={`${input} w-24`} /> {currency} (0 = always)</Row>
        <Row title="Old receipts">warn after <input name="oldReceiptDays" aria-label="Old after days" type="number" min={0} max={365} defaultValue={value.oldReceiptDays} className={`${input} w-20`} /> days (0 = never)</Row>
        <Row title="Small claims">up to <input name="noApprovalUpTo" aria-label="Small claims up to" inputMode="decimal" defaultValue={value.noApprovalUpTo} className={`${input} w-24`} /> {currency} without any warning need no approval (0 = every claim needs approval)</Row>
        <Row title="Own car"><input name="distanceRate" aria-label="Rate" inputMode="decimal" defaultValue={value.distanceRate} className={`${input} w-24`} /> {currency} per <select name="distanceUnit" aria-label="Unit" defaultValue={value.distanceUnit} className={input}><option value="km">km</option><option value="mile">mile</option></select><span className="w-full text-xs text-slate-500">Check the official rate of your country every year. Older expenses keep their rate.</span></Row>
        <Row title="Company cards"><label className="flex items-center gap-2"><input type="checkbox" name="companyCards" defaultChecked={value.companyCards} />Our people have company cards. Card payments are recorded, but not paid back.</label></Row>
        <Row title="Reading of receipts"><label className="flex items-center gap-2"><input type="checkbox" name="aiReading" defaultChecked={value.aiReading} />AI fills in the shop, date, amount and VAT. The employee checks it.</label><span className="w-full text-xs text-slate-500">{aiReady ? "The photo is sent to Anthropic (Claude) to be read. Typing by hand always works." : "Not active on the server yet, so people type their receipts by hand."}</span></Row>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="font-semibold text-slate-900">Trips</h2>
        <Row title="Approval before a trip"><label className="flex items-center gap-2"><input type="checkbox" name="tripApproval" checked={on.tripApproval} onChange={(e) => setOn({ ...on, tripApproval: e.target.checked })} />Needed</label>{on.tripApproval ? <>above <input name="tripApprovalAbove" aria-label="Trip approval above" inputMode="decimal" defaultValue={value.tripApprovalAbove} className={`${input} w-24`} /> {currency} (0 = every trip)</> : <input type="hidden" name="tripApprovalAbove" value={value.tripApprovalAbove} />}</Row>
        <Row title="Money in advance"><label className="flex items-center gap-2"><input type="checkbox" name="advances" checked={on.advances} onChange={(e) => setOn({ ...on, advances: e.target.checked })} />Possible</label>{on.advances ? <>up to <input name="advanceMax" aria-label="Money in advance up to" inputMode="decimal" defaultValue={value.advanceMax} className={`${input} w-24`} /> {currency} per trip. It always needs approval and is deducted from the claim.</> : <input type="hidden" name="advanceMax" value={value.advanceMax} />}</Row>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="font-semibold text-slate-900">Reminders by email</h2>
        <Row title="To approvers">every <input name="approverRemind" aria-label="Remind approvers after days" type="number" min={0} max={365} defaultValue={value.approverRemind} className={`${input} w-20`} /> days until they decide (0 = off)</Row>
        <Row title="To employees">every <input name="unsentRemind" aria-label="Remind employees after days" type="number" min={0} max={365} defaultValue={value.unsentRemind} className={`${input} w-20`} /> days about receipts they did not send (0 = off)</Row>
      </section>
      <button disabled={pending} className="rounded-lg bg-blue-700 px-5 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{pending ? "Saving…" : "Save settings"}</button>
    </form>
  );
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="grid gap-1 sm:grid-cols-[11rem_1fr] sm:gap-4"><span className="pt-1 font-medium text-slate-900">{title}</span><div className="flex flex-wrap items-center gap-2 text-slate-700">{children}</div></div>;
}
