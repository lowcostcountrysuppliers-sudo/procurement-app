"use client";

// The filter row above the numbers. Choosing something reloads the page at once.
export function FilterForm({ selects, hidden, search }: { selects: { name: string; label: string; value: string; options: { value: string; label: string }[] }[]; hidden: Record<string, string>; search?: string }) {
  return (
    <form className="flex flex-wrap gap-2" onChange={(e) => { if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit(); }}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {selects.map((s) => (
        <select key={`${s.name}-${s.value}`} name={s.name} defaultValue={s.value} aria-label={s.label} className={`max-w-56 rounded-full border bg-white px-3 py-2 text-sm ${s.value && s.name !== "year" ? "border-blue-500 text-blue-800" : "border-slate-300 text-slate-700"}`}>
          {s.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ))}
      {search !== undefined && <><input name="q" defaultValue={search} placeholder="Search text, item, PO, invoice…" aria-label="Search" className="min-w-48 flex-1 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm" /><button className="rounded-full bg-slate-800 px-4 py-1.5 text-sm font-medium text-white">Search</button></>}
    </form>
  );
}
