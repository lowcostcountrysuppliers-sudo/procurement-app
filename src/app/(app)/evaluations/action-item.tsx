import Link from "next/link";
import { today } from "@/lib/dates";
import { formatDate } from "@/lib/po";
import { SubmitButton } from "@/components/submit-button";
import { updateAction } from "./actions";

type Item = { id: string; description: string; dueDate: Date; doneAt: Date | null; doneNote: string | null; ownerName: string };
export function ActionItem({ action: a, supplier, canClose, canDelete, from }: { action: Item; supplier?: { name: string; href?: string }; canClose: boolean; canDelete: boolean; from: string }) {
  const late = !a.doneAt && a.dueDate < today();
  const hidden = <><input type="hidden" name="id" value={a.id} /><input type="hidden" name="from" value={from} /></>;
  const small = "rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50";
  return (
    <li className="flex flex-wrap items-start gap-3 py-3 text-sm">
      <span className={`mt-0.5 rounded-full px-2 py-0.5 text-xs font-medium ${a.doneAt ? "bg-green-50 text-green-700" : late ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}>{a.doneAt ? "Done" : late ? "Overdue" : "Open"}</span>
      <div className="min-w-56 flex-1">
        {supplier && <p className="font-medium text-slate-900">{supplier.href ? <Link href={supplier.href} className="text-blue-700 hover:underline">{supplier.name}</Link> : supplier.name}</p>}
        <p className="whitespace-pre-wrap text-slate-800">{a.description}</p>
        <p className="text-xs text-slate-500">{a.ownerName} · due {formatDate(a.dueDate)}{a.doneAt && ` · done ${formatDate(a.doneAt)}`}{a.doneNote && ` · ${a.doneNote}`}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canClose && (a.doneAt
          ? <form action={updateAction}>{hidden}<SubmitButton name="op" value="reopen" className={small}>Reopen</SubmitButton></form>
          : <form action={updateAction} className="flex gap-2">{hidden}<input name="note" maxLength={500} placeholder="Result (optional)" aria-label="Result" className="w-36 rounded-md border border-slate-300 px-2 py-1 text-xs" /><SubmitButton name="op" value="done" className={small}>Mark as done</SubmitButton></form>)}
        {canDelete && <form action={updateAction}>{hidden}<SubmitButton name="op" value="delete" className="px-1 text-xs text-red-600 hover:underline">Remove</SubmitButton></form>}
      </div>
    </li>
  );
}
