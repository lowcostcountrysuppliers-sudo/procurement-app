"use client";

import { usePathname } from "next/navigation";
import { helpFor, type Help } from "@/lib/help";
import { Hint } from "./hint";

export function HelpText({ help, extra }: { help: Help; extra?: string }) {
  return (
    <span className="block">
      <b className="block text-slate-900">{help.title}</b>
      <span role="list" className="mt-1.5 block space-y-1.5">{help.steps.map((s, i) => <span role="listitem" key={s} className="flex gap-2"><span aria-hidden className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-semibold text-blue-800">{i + 1}</span><span>{s}</span></span>)}</span>
      {(help.note || extra) && <span className="mt-2 block text-xs text-slate-500">{[extra, help.note].filter(Boolean).join(" ")}</span>}
    </span>
  );
}

// "How does this page work?" in the bar at the top of every screen.
export function PageHelp({ buyer }: { buyer: boolean }) {
  const path = usePathname(), help = helpFor(path, buyer);
  if (!help) return null;
  return <Hint key={path} wide className="mr-auto" label={<span className="flex items-center gap-1.5 text-sm font-medium text-blue-700"><span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-100 text-xs font-bold">?</span>How does this page work?</span>}><HelpText help={help} /></Hint>;
}
