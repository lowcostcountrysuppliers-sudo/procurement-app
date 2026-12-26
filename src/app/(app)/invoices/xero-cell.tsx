"use client";

import { useFormStatus } from "react-dom";
import type { XeroState } from "@/lib/xero-sync";
import { xeroAction } from "./actions";

const pill = "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium";

// Where an invoice stands in Xero. It also works inside the form of the payment list: the button has its own action.
export function XeroCell({ id, x, from }: { id: string; x: XeroState | null; from?: "invoice" }) {
  const { pending } = useFormStatus();
  if (!x) return null;
  const send = (label: string) => (
    <button formAction={(fd) => { fd.set("xeroId", id); fd.set("from", from ?? ""); return xeroAction(fd); }} formNoValidate disabled={pending} className="whitespace-nowrap font-semibold text-blue-700 hover:underline disabled:opacity-60">{label}</button>
  );
  const open = x.url && <a href={x.url} target="_blank" rel="noreferrer" className="whitespace-nowrap font-semibold text-blue-700 hover:underline">Open in Xero</a>;
  if (x.state === "in") return <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={`${pill} bg-green-50 text-green-700`}>In Xero</span>{open}</span>;
  if (x.state === "sending") return <span className={`${pill} bg-blue-50 text-blue-800`}>Being sent</span>;
  if (x.state === "old") return <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span title={x.text} className={`${pill} bg-slate-100 text-slate-700`}>Not sent</span>{send("Send to Xero")}</span>;
  return <span className="block min-w-48 max-w-md"><span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={`${pill} bg-red-50 text-red-700`}>{x.url ? "Check in Xero" : "Not sent"}</span>{send("Try again")}{open}</span><span className="mt-1 block text-slate-600">{x.text}</span></span>;
}
