"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { shrink } from "@/lib/shrink";

const MAX_FILES = 30, TYPES = "image/jpeg,image/png,image/webp,application/pdf";
// The button and drop area for invoices. Uploads three at a time and shows what went wrong per file.
export function Upload({ reading, ai }: { reading: boolean; ai: boolean }) {
  const router = useRouter(), pick = useRef<HTMLInputElement>(null);
  const [total, setTotal] = useState(0), [done, setDone] = useState(0), [errors, setErrors] = useState<string[]>([]), [over, setOver] = useState(false);
  const busy = done < total;
  useEffect(() => {
    if (!reading || busy) return;
    const t = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(t);
  }, [reading, busy, router]);
  async function send(list: File[]) {
    if (!list.length || busy) return;
    const files = list.slice(0, MAX_FILES), queue = [...files];
    setErrors(list.length > MAX_FILES ? [`You can add ${MAX_FILES} invoices at once. We took the first ${MAX_FILES}, please add the others after this.`] : []);
    setTotal(files.length); setDone(0);
    const work = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const body = new FormData();
        body.set("file", await shrink(f));
        let problem: string | null = null;
        try {
          const res = await fetch("/invoices/files", { method: "POST", body });
          if (!res.ok) problem = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `${f.name} could not be uploaded.`;
        } catch { problem = `${f.name} could not be uploaded. Check your connection and try again.`; }
        if (problem) setErrors((x) => [...x, problem]);
        setDone((n) => n + 1);
      }
    };
    await Promise.all([work(), work(), work()]);
    router.refresh();
  }
  return (
    <div className="space-y-2">
      <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void send([...e.dataTransfer.files]); }}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed px-5 py-4 ${over ? "border-blue-600 bg-blue-50" : "border-slate-300 bg-white"}`}>
        <div><p className="font-semibold text-slate-900">{busy ? `Uploading ${Math.min(done + 1, total)} of ${total}…` : "Drop invoices here"}</p><p className="text-sm text-slate-500">PDF or photo, one invoice per file.{ai ? " The app reads them and finds the order. You check the result." : ""}</p></div>
        <input ref={pick} type="file" multiple accept={TYPES} onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; void send(l); }} className="sr-only" aria-label="Choose invoices" tabIndex={-1} />
        <button type="button" disabled={busy} onClick={() => pick.current?.click()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">Upload invoices</button>
      </div>
      {errors.map((e, i) => <p key={i} role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{e}</p>)}
    </div>
  );
}
