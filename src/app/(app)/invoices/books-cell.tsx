"use client";

import { useFormStatus } from "react-dom";
import type { BooksState } from "@/lib/books-sync";
import { booksAction } from "./actions";

const pill = "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium";

// Where an invoice or an expense claim stands in the accounting program. Only Finance can send it. It also works inside the form of the payment list: the button has its own action.
export function BooksCell({ id, x, from, may = true, action = booksAction }: { id: string; x: BooksState | null; from?: "invoice" | "page"; may?: boolean; action?: (fd: FormData) => Promise<unknown> }) {
  const { pending } = useFormStatus();
  if (!x) return null;
  const send = (label: string) => may && (
    <button formAction={async (fd) => { fd.set("booksId", id); fd.set("from", from ?? ""); await action(fd); }} formNoValidate disabled={pending} className="whitespace-nowrap font-semibold text-blue-700 hover:underline disabled:opacity-60">{label}</button>
  );
  const open = x.url && <a href={x.url} target="_blank" rel="noreferrer" className="whitespace-nowrap font-semibold text-blue-700 hover:underline">Open in {x.program}</a>;
  if (x.state === "in") return <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={`${pill} bg-green-50 text-green-700`}>{x.text}</span>{open}</span>;
  if (x.state === "sending") return <span className={`${pill} bg-blue-50 text-blue-800`}>Being sent</span>;
  if (x.state === "old") return <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span title={x.text} className={`${pill} bg-slate-100 text-slate-700`}>Not sent</span>{send(`Send to ${x.program}`)}</span>;
  return <span className="block min-w-48 max-w-md"><span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={`${pill} bg-red-50 text-red-700`}>{x.url ? `Check in ${x.program}` : "Not sent"}</span>{send("Try again")}{open}</span><span className="mt-1 block text-slate-600">{x.text}</span></span>;
}
