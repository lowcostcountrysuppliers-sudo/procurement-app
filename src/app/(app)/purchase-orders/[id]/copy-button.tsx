"use client";

import { useState } from "react";

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true))}
      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs">{done ? "Copied" : "Copy link"}</button>
  );
}
