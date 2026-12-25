"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { DateInput } from "@/components/date-input";
import { shrink } from "@/lib/shrink";

type Line = { no: number; itemNo: string | null; description: string; uom: string; ordered: number; good: number; service: boolean };
const box = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums", FILES = "image/jpeg,image/png,image/webp,application/pdf";
const show = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 4 });
const round = (n: number) => Math.round(n * 1e4) / 1e4;

export function ReceiveForm({ action, poId, lines, today, buyer, service }: { action: (fd: FormData) => Promise<{ error: string }>; poId: string; lines: Line[]; today: string; buyer: string | null; service: boolean }) {
  const [got, setGot] = useState<Record<number, string>>({}), [bad, setBad] = useState<Record<number, string>>({}), [photos, setPhotos] = useState<Record<number, number>>({});
  const [state, send, busy] = useActionState(async (_: { error: string } | null, fd: FormData) => {
    const small = new FormData();
    for (const [k, v] of fd.entries()) if (!(v instanceof File)) small.append(k, v); else if (v.size) small.append(k, await shrink(v));
    return action(small);
  }, null);
  const open = (l: Line) => Math.max(0, round(l.ordered - l.good));
  const damaged = lines.filter((l) => Number(bad[l.no]) > 0), any = lines.some((l) => Number(got[l.no]) > 0);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => send(fd)); }} className="space-y-5">
      <input type="hidden" name="poId" value={poId} />
      <section className="grid gap-5 rounded-2xl border border-slate-200 bg-white p-5 text-sm sm:grid-cols-3">
        <label className="block font-medium text-slate-700">{service ? "Done on" : "Arrived on"}<DateInput name="receivedOn" required max={today} defaultValue={today} className={`${box} mt-1 w-full font-normal`} /></label>
        <label className="block font-medium text-slate-700">{service ? "Number of the work report (optional)" : "Delivery note number (optional)"}<input name="deliveryNoteNo" maxLength={60} className={`${box} mt-1 block w-full font-normal`} /></label>
        <label className="block font-medium text-slate-700">{service ? "Photo or PDF of the report (optional)" : "Photo or PDF of the delivery note"}<input type="file" name="note" accept={FILES} multiple className="mt-1 block w-full text-sm font-normal text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium" /></label>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-900">{service ? "What was done?" : "What arrived?"}</h2>
          <button type="button" onClick={() => { setGot(Object.fromEntries(lines.map((l) => [l.no, open(l) ? String(open(l)) : ""]))); setBad({}); }} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">{service ? "Everything is done" : "Everything arrived in full"}</button>
        </div>
        <p className="mt-1 text-sm text-slate-500">{service ? "Only a part is done? Type only that part. You can confirm the rest later." : "Only a part arrived? Type only what is here and leave the rest empty. You can receive the rest later."}</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500"><tr>{["Item", "Ordered", service ? "Done" : "Arrived", service ? "" : "Of these damaged or wrong", service ? "" : "Good"].map((h, i) => <th key={i} className="whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l) => {
                const g = Number(got[l.no]) || 0, b = Number(bad[l.no]) || 0, good = round(g - b), left = round(open(l) - good);
                return (
                  <tr key={l.no} className="align-top">
                    <td className="py-3 pr-4"><span className="block font-semibold text-slate-900">{l.description}</span><span className="text-slate-500">{l.itemNo ?? `Line ${l.no}`}</span></td>
                    <td className="whitespace-nowrap py-4 pr-4">{show(l.ordered)} {l.uom}{l.good > 0 && <span className="block text-xs text-slate-500">{open(l) ? `${show(l.good)} arrived before` : "complete"}</span>}</td>
                    <td className="py-2.5 pr-4"><input type="number" step="any" min="0" name={`q_${l.no}`} value={got[l.no] ?? ""} onChange={(e) => setGot({ ...got, [l.no]: e.target.value })} aria-label={`${service ? "Done" : "Arrived"}: ${l.description}`} placeholder="0" className={`${box} w-28`} /></td>
                    <td className="py-2.5 pr-4">{!l.service && (
                      <span className="block space-y-2">
                        <input type="number" step="any" min="0" max={g || undefined} name={`d_${l.no}`} value={bad[l.no] ?? ""} onChange={(e) => setBad({ ...bad, [l.no]: e.target.value })} disabled={!g} aria-label={`Damaged or wrong: ${l.description}`} placeholder="0" className={`${box} w-28 disabled:bg-slate-50 ${b ? "border-amber-500" : ""}`} />
                        {b > 0 && <><input name={`r_${l.no}`} required maxLength={300} placeholder="What is wrong?" aria-label={`What is wrong: ${l.description}`} className={`${box} block w-64`} />
                          <label className="block cursor-pointer text-xs font-medium text-blue-700 hover:underline">{photos[l.no] ? `${photos[l.no]} photo${photos[l.no] === 1 ? "" : "s"} added` : "Add photos"}<input type="file" name={`p_${l.no}`} accept={FILES} multiple onChange={(e) => setPhotos({ ...photos, [l.no]: e.target.files?.length ?? 0 })} className="sr-only" /></label></>}
                      </span>)}</td>
                    <td className="whitespace-nowrap py-4 font-semibold">{g > 0 && (left > 0 ? <span className="text-amber-700">{show(good)}, {show(left)} still open</span> : left < 0 ? <span className="text-amber-700">{show(good)}, {show(-left)} more than ordered</span> : <span className="text-green-700">{show(good)} ✓</span>)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {damaged.length > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800">{damaged.map((l) => `${show(Number(bad[l.no]))} ${l.uom}`).join(", ")} damaged or wrong.{buyer ? ` ${buyer} gets an email.` : " Please talk to the supplier."}</p>}
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <div className="flex gap-3">
        <button disabled={busy || !any} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Saving…" : service ? "Confirm service" : "Save receipt"}</button>
        <Link href="/goods-receipt" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</Link>
        {!any && <span className="self-center text-sm text-slate-500">{service ? "Type what was done first." : "Type what arrived first."}</span>}
      </div>
    </form>
  );
}
