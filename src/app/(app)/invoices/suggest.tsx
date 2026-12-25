"use client";

import { useEffect, useId, useRef, useState } from "react";

export type Suggestion = { value: string; label: string; sub?: string };
// A field that suggests names while you type. The form gets the value of the chosen one.
export function Suggest({ kind, name, label, placeholder, value = "", text = "", onPick, unsure }: { kind: "supplier" | "item"; name?: string; label: string; placeholder: string; value?: string; text?: string; onPick?: (s: Suggestion | null) => void; unsure?: boolean }) {
  const [typed, setTyped] = useState(text), [picked, setPicked] = useState(value), [list, setList] = useState<Suggestion[] | null>(null), [at, setAt] = useState(0);
  const id = useId(), box = useRef<HTMLDivElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), last = useRef(0);
  useEffect(() => {
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setList(null); };
    document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("pointerdown", close); clearTimeout(timer.current); };
  }, []);
  const ask = (q: string) => {
    clearTimeout(timer.current);
    if (!q.trim()) return setList(null);
    timer.current = setTimeout(async () => {
      const n = ++last.current;
      try {
        const res = await fetch(`/invoices/suggest?kind=${kind}&q=${encodeURIComponent(q)}`);
        if (res.ok && n === last.current) { setList((await res.json()) as Suggestion[]); setAt(0); }
      } catch { /* the next key tries again */ }
    }, 180);
  };
  const pick = (s: Suggestion) => { setTyped(s.label); setPicked(s.value); setList(null); onPick?.(s); };
  const change = (v: string) => { setTyped(v); if (picked) { setPicked(""); onPick?.(null); } ask(v); };
  const mark = (s: string) => { const i = s.toLowerCase().indexOf(typed.trim().toLowerCase()); return i < 0 || !typed.trim() ? s : <>{s.slice(0, i)}<b>{s.slice(i, i + typed.trim().length)}</b>{s.slice(i + typed.trim().length)}</>; };
  return (
    <div ref={box} className="relative">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      <input id={id} value={typed} onChange={(e) => change(e.target.value)} onFocus={() => !picked && ask(typed)} placeholder={placeholder} autoComplete="off" role="combobox" aria-expanded={!!list} aria-controls={`${id}-list`}
        onKeyDown={(e) => { if (!list) return; if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(at + 1, list.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(at - 1, 0)); } else if (e.key === "Enter" && list[at]) { e.preventDefault(); pick(list[at]); } else if (e.key === "Escape") setList(null); }}
        className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 text-sm ${unsure ? "border-amber-500 bg-amber-50" : "border-slate-300"}`} />
      {name && <input type="hidden" name={name} value={picked} />}
      {name && <input type="hidden" name={`${name}Text`} value={picked ? typed : ""} />}
      {list && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-80 w-full min-w-64 overflow-auto rounded-xl border border-slate-200 bg-white p-1.5 text-sm shadow-lg">
          {list.map((s, i) => <li key={s.value} role="option" aria-selected={i === at} onPointerDown={(e) => { e.preventDefault(); pick(s); }} onPointerEnter={() => setAt(i)} className={`cursor-pointer rounded-lg px-3 py-2 ${i === at ? "bg-blue-50" : ""}`}><span className="block text-slate-900">{mark(s.label)}</span>{s.sub && <span className="block text-xs text-slate-500">{mark(s.sub)}</span>}</li>)}
          {!list.length && <li className="px-3 py-2 text-slate-500">Nothing found.</li>}
        </ul>
      )}
    </div>
  );
}
