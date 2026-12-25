"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

// The products ticked for comparing. They stay ticked while the person searches and turns pages.
type Ticked = { id: string; name: string }[];
const KEY = "catalog-compare", MAX = 4, listeners = new Set<() => void>();
const read = () => { try { return sessionStorage.getItem(KEY) ?? "[]"; } catch { return "[]"; } };
const write = (list: Ticked) => { try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch { /* no storage: nothing to compare */ } listeners.forEach((f) => f()); };
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const useTicked = (): Ticked => { const raw = useSyncExternalStore(subscribe, read, () => "[]"); try { return JSON.parse(raw); } catch { return []; } };

export function CompareTick({ id, name }: { id: string; name: string }) {
  const list = useTicked(), on = list.some((x) => x.id === id), full = !on && list.length >= MAX;
  return (
    <label className={`flex items-center gap-2 text-sm ${full ? "text-slate-400" : "text-slate-600"}`} title={full ? `You can compare up to ${MAX} products` : undefined}>
      <input type="checkbox" checked={on} disabled={full} onChange={() => write(on ? list.filter((x) => x.id !== id) : [...list, { id, name }])} className="h-4 w-4" aria-label={`Compare ${name}`} /> Compare
    </label>
  );
}

export function CompareBar() {
  const list = useTicked();
  if (!list.length) return null;
  return (
    <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
      <span className="min-w-0 flex-1 truncate">{list.length} product{list.length === 1 ? "" : "s"} ticked: {list.map((x) => x.name).join(", ")}</span>
      <span className="flex items-center gap-4">
        <button type="button" onClick={() => write([])} className="text-slate-300 hover:underline">Clear</button>
        {list.length > 1 ? <Link href={`/catalog/shop/compare?ids=${list.map((x) => x.id).join(",")}`} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold hover:bg-blue-500">Compare</Link> : <span className="text-slate-300">Tick one more to compare</span>}
      </span>
    </div>
  );
}
