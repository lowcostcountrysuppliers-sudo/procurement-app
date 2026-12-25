"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { decideLines } from "../actions";

type Decision = "ACCEPT" | "REJECT" | "HOLD";
export type Row = {
  id: string; item: string; sub: string; uom: string; ordered: number | null; good: number | null; damaged: number; before: number; qty: number; orderPrice: string | null; price: string; pct: number; lower: boolean;
  badPrice: boolean; badQty: boolean; extra: boolean; waiting: boolean; rounding: boolean; state: "OK" | "DIFF" | "WAIT"; tooMuch: string | null; why: string; decision: Decision | null; may: boolean; by: string | null;
};
const n = (v: number) => v.toLocaleString("en-GB", { maximumFractionDigits: 4 });
const LOOK = { ACCEPT: ["✓", "border-green-600 bg-green-600", "Accept"], REJECT: ["–", "border-red-600 bg-red-600", "Reject"], HOLD: ["!", "border-amber-500 bg-amber-500", "Hold"] } as const;

export function LinesForm({ invoiceId, rows, edit, supplier }: { invoiceId: string; rows: Row[]; edit: boolean; supplier: string }) {
  // A line that matches is accepted already.
  const start = (r: Row): Decision | "" => r.decision ?? (r.state === "OK" ? "ACCEPT" : "");
  const [on, setOn] = useState<Record<string, Decision | "">>(Object.fromEntries(rows.map((r) => [r.id, start(r)])));
  const all = (d: Decision) => setOn({ ...on, ...Object.fromEntries(rows.filter((r) => r.may && (d === "HOLD" || r.state !== "OK")).map((r) => [r.id, d])) });
  const changed = rows.filter((r) => on[r.id] !== start(r)), rejects = changed.some((r) => on[r.id] === "REJECT"), accepts = changed.some((r) => on[r.id] === "ACCEPT" && r.state !== "OK");
  const problems = rows.filter((r) => r.state !== "OK");
  return (
    <form action={decideLines} className="space-y-4">
      <input type="hidden" name="id" value={invoiceId} />
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>
            {["Item", "Ordered", "Arrived good", "Invoiced", "Order price", "Invoice price", "Too much", "Accept", "Reject", "Hold"].map((h, i) => <th key={h} className={`border-b border-slate-200 pb-2 align-bottom font-medium ${i >= 7 ? "px-0.5 text-center" : "pr-2"} ${i >= 4 && i < 7 ? "text-right" : ""}`}>{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="min-w-28 py-3 pr-2"><span className="block font-semibold text-slate-900">{r.item}</span><span className="text-slate-500">{r.sub}</span>
                  {r.extra && <span className="block text-xs font-medium text-red-700">Not on the order</span>}{r.rounding && r.ordered === null && <span className="block text-xs text-slate-500">Rounding</span>}
                  {r.waiting && <span className="block text-xs font-medium text-amber-700">Goods not here yet</span>}{r.by && <span className="block text-xs text-slate-500">{r.decision === "HOLD" ? "On hold" : `${LOOK[r.decision!][2]}ed`} by {r.by}</span>}</td>
                <td className="whitespace-nowrap py-3 pr-2">{r.ordered === null ? "–" : `${n(r.ordered)} ${r.uom}`}{r.before > 0 && <span className="block text-xs text-slate-500">{n(r.before)} on earlier invoices</span>}</td>
                <td className="whitespace-nowrap py-3 pr-2">{r.good === null ? "–" : <span className={r.badQty && r.good < r.before + r.qty ? "font-semibold text-red-700" : ""}>{n(r.good)}</span>}{r.damaged > 0 && <span className="block text-xs text-slate-500">{n(r.damaged)} damaged</span>}</td>
                <td className="whitespace-nowrap py-3 pr-2"><span className={r.badQty ? "rounded-md bg-red-50 px-1.5 py-0.5 font-semibold text-red-700" : ""}>{n(r.qty)}</span></td>
                <td className="whitespace-nowrap py-3 pr-2 text-right tabular-nums">{r.orderPrice ?? "–"}</td>
                <td className="whitespace-nowrap py-3 pr-2 text-right tabular-nums"><span className={r.badPrice ? "rounded-md bg-red-50 px-1.5 py-0.5 font-semibold text-red-700" : r.lower ? "font-semibold text-green-700" : ""}>{r.price}</span>{r.pct !== 0 && <span className={`mt-0.5 block text-xs font-semibold ${r.pct > 0 ? "text-red-700" : "text-green-700"}`}>{r.pct > 0 ? "+" : "−"}{Math.abs(r.pct)}%</span>}</td>
                <td className="whitespace-nowrap py-3 pr-2 text-right font-semibold tabular-nums">{r.tooMuch ?? "–"}</td>
                {(["ACCEPT", "REJECT", "HOLD"] as const).map((d) => {
                  const chosen = on[r.id] === d, [sign, cls, word] = LOOK[d];
                  return <td key={d} className="px-0.5 py-2 text-center"><button type="button" disabled={!edit || !r.may} aria-pressed={chosen} aria-label={`${word}: ${r.item}`} title={word} onClick={() => setOn({ ...on, [r.id]: chosen && r.state !== "OK" ? "" : d })}
                    className={`h-8 w-8 rounded-lg border text-sm font-bold ${chosen ? `${cls} text-white` : "border-slate-300 bg-white text-slate-400 enabled:hover:border-slate-500 enabled:hover:text-slate-700"} disabled:cursor-default ${!chosen ? "disabled:opacity-40" : ""}`}>{sign}</button></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {edit && rows.map((r) => r.may && <input key={r.id} type="hidden" name={`l_${r.id}`} value={on[r.id]} />)}
        <p className="mt-3 text-sm text-slate-500">Lines that match are already accepted.{problems.length > 0 && " For rejected lines the supplier gets a request for a credit note."}</p>
      </section>
      {edit && (
        <>
          {(accepts || rejects || changed.some((r) => on[r.id] === "HOLD")) && <label className="block text-sm font-medium text-slate-700">{accepts ? "Why do you accept the difference?" : rejects ? `Message to ${supplier} (optional)` : "Why is it on hold? (optional)"}<input name="reason" required={accepts} maxLength={500} placeholder={accepts ? "For example: the supplier told me about the new price" : ""} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal" />{accepts && rejects && <span className="mt-1 block text-xs font-normal text-slate-500">{supplier} also gets this text with the request for the credit note.</span>}</label>}
          <div className="flex flex-wrap gap-2">
            {changed.length > 0 ? <SubmitButton className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">{rejects ? "Save and email the supplier" : "Save"}</SubmitButton> : <button type="button" disabled className="rounded-lg bg-slate-300 px-4 py-2 text-sm font-semibold text-white">Save</button>}
            {problems.length > 0 && <button type="button" onClick={() => all("ACCEPT")} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Accept all</button>}
            <button type="button" onClick={() => all("HOLD")} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Hold all</button>
            {problems.length > 0 && <button type="button" onClick={() => all("REJECT")} className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Reject all</button>}
          </div>
        </>
      )}
    </form>
  );
}
