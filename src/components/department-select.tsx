"use client";
import { useState } from "react";

// Department dropdown with a "+ New department" choice that shows a text box.
export function DepartmentSelect({ names, defaultValue = "", className = "", compact = false }: { names: string[]; defaultValue?: string; className?: string; compact?: boolean }) {
  const [v, setV] = useState(defaultValue);
  return (
    <span className={compact ? "flex gap-1" : "mt-1 flex flex-col gap-1"}>
      <select name="department" value={v} onChange={(e) => setV(e.target.value)} aria-label="Department" className={className}>
        <option value="">— No department —</option>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value="__new">+ New department…</option>
      </select>
      {v === "__new" && <input name="departmentNew" required autoFocus placeholder="New department name" aria-label="New department name" className={className} />}
    </span>
  );
}
