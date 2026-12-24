"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const MAX_FILES = 20, MAX_SIDE = 2200;
const TYPES = "image/jpeg,image/png,image/webp,application/pdf";

// Phone photos are made smaller before the upload: faster on a mobile network and still easy to read.
async function shrink(file: File): Promise<File> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return file;
  try {
    const img = await createImageBitmap(file), scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    if (scale === 1 && file.type === "image/jpeg" && file.size < 1_500_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); // transparent pictures get a white page
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" }) : file;
  } catch {
    return file; // the server says which formats it can read
  }
}

// Drop zone for up to 20 receipts. Uploads three at a time and shows what went wrong per file.
export function Upload({ tripId, reading, ai }: { tripId?: string; reading: boolean; ai: boolean }) {
  const router = useRouter();
  const [total, setTotal] = useState(0), [done, setDone] = useState(0), [errors, setErrors] = useState<string[]>([]), [over, setOver] = useState(false), [split, setSplit] = useState(true), [cut, setCut] = useState<string[]>([]);
  const pick = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null);
  const busy = done < total;

  // Looks for finished readings while the server is still reading receipts.
  useEffect(() => {
    if (!reading || busy) return;
    const t = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(t);
  }, [reading, busy, router]);

  async function send(list: File[]) {
    if (!list.length || busy) return;
    const files = list.slice(0, MAX_FILES);
    setErrors(list.length > MAX_FILES ? [`You can add ${MAX_FILES} receipts at once. We took the first ${MAX_FILES}, please add the others after this.`] : []);
    setTotal(files.length); setDone(0); setCut([]);
    const queue = [...files];
    const work = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const body = new FormData();
        body.set("file", await shrink(f));
        if (tripId) body.set("tripId", tripId);
        if (!split) body.set("split", "no");
        let problem: string | null = null;
        try {
          const res = await fetch("/expenses/receipts", { method: "POST", body });
          const answer = (await res.json().catch(() => null)) as { error?: string; ids?: string[] } | null;
          if (!res.ok) problem = answer?.error ?? `${f.name} could not be uploaded.`;
          else if ((answer?.ids?.length ?? 0) > 1) setCut((x) => [...x, `${f.name}: ${answer!.ids!.length} receipts`]);
        } catch { problem = `${f.name} could not be uploaded. Check your connection and try again.`; }
        if (problem) setErrors((x) => [...x, problem]);
        setDone((n) => n + 1);
      }
    };
    await Promise.all([work(), work(), work()]);
    router.refresh();
  }
  const chosen = (e: React.ChangeEvent<HTMLInputElement>) => { const list = [...(e.target.files ?? [])]; e.target.value = ""; void send(list); };

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void send([...e.dataTransfer.files]); }}
        className={`flex flex-wrap items-center justify-center gap-x-5 gap-y-3 rounded-2xl border-2 border-dashed px-5 py-7 text-center ${over ? "border-blue-600 bg-blue-50" : "border-slate-300 bg-white"}`}>
        <div>
          <p className="font-semibold text-slate-900">{busy ? `Uploading receipt ${Math.min(done + 1, total)} of ${total}…` : "Drop your receipts here"}</p>
          <p className="text-sm text-slate-500">Photos, scans or PDF, up to {MAX_FILES} files at once.{ai ? " We read the shop, date, amount and VAT for you." : ""}</p>
        </div>
        <input ref={pick} type="file" multiple accept={TYPES} onChange={chosen} className="sr-only" aria-label="Choose receipts" tabIndex={-1} />
        <input ref={camera} type="file" accept="image/jpeg,image/png" capture="environment" onChange={chosen} className="sr-only" aria-label="Take a photo of a receipt" tabIndex={-1} />
        <span className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => camera.current?.click()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 md:hidden">Take a photo</button>
          <button type="button" disabled={busy} onClick={() => pick.current?.click()} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Choose files</button>
        </span>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={split} disabled={busy} onChange={(e) => setSplit(e.target.checked)} className="h-4 w-4" />Several receipts on one scanned page: make one expense from each</label>
      {!busy && cut.length > 0 && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">We found several receipts on one page and made one expense from each. {cut.join(", ")}. Please check that nothing is cut off.</p>}
      {errors.map((e, i) => <p key={i} role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{e}</p>)}
    </div>
  );
}
