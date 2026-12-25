"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addToBasket } from "./actions";

export function AddToBasket({ itemId, label, start, unit, wide }: { itemId: string; label: string; start: number; unit: string; wide?: boolean }) {
  const [qty, setQty] = useState(String(start)), [note, setNote] = useState<{ ok: boolean; lines: string[] } | null>(null), [pending, run] = useTransition(), router = useRouter();
  return (
    <form className="min-w-40" onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        const r = await addToBasket(itemId, Number(qty));
        setNote(r.error ? { ok: false, lines: [r.error] } : { ok: true, lines: [`In your basket: ${r.total!.toLocaleString("en-GB")} ${unit}`, ...r.warnings!] });
        if (!r.error) router.refresh();
      });
    }}>
      <span className="flex items-center gap-2">
        <input value={qty} onChange={(e) => setQty(e.target.value)} type="number" min="0" step="any" required aria-label={`Quantity of ${label}`} className="w-20 rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
        <button disabled={pending} aria-label={`Add ${label} to the basket`} className={`rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 ${wide ? "flex-1" : ""}`}>{pending ? "…" : "Add"}</button>
      </span>
      {note && <span role="status" className="mt-1 block max-w-64 text-xs">{note.lines.map((l, i) => <span key={l} className={`block ${!note.ok ? "text-red-700" : i ? "text-amber-700" : "text-green-700"}`}>{l}</span>)}</span>}
    </form>
  );
}
