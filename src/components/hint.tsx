"use client";

import { useEffect, useId, useRef, useState } from "react";

// A short explanation that opens when the mouse is over it, with the keyboard, or with a tap.
export function Hint({ label, children, wide, className = "" }: { label: React.ReactNode; children: React.ReactNode; wide?: boolean; className?: string }) {
  const [open, setOpen] = useState(false), id = useId(), box = useRef<HTMLSpanElement>(null);
  // The box moves to the left when it would leave the screen, and above the word when there is no room below.
  const [shift, setShift] = useState(0), [above, setAbove] = useState(false);
  const show = () => { const r = box.current?.getBoundingClientRect(), width = Math.min(wide ? 384 : 256, window.innerWidth - 16); if (r) { setShift(Math.min(0, window.innerWidth - 8 - width - r.left)); setAbove(window.innerHeight - r.bottom < 280 && r.top > 280); } setOpen(true); };
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", close); document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", close); };
  }, [open]);
  return (
    <span ref={box} className={`relative inline-block ${className}`} onPointerEnter={(e) => e.pointerType === "mouse" && show()} onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}>
      <button type="button" aria-describedby={open ? id : undefined} aria-expanded={open} onFocus={show} onBlur={() => setOpen(false)} onClick={show} className="cursor-help rounded-md text-left outline-offset-2">{label}</button>
      {open && <span id={id} role="tooltip" style={{ left: shift }} className={`absolute z-30 block max-w-[calc(100vw-1rem)] ${above ? "bottom-full pb-1.5" : "top-full pt-1.5"} text-left font-normal normal-case ${wide ? "w-96" : "w-64"}`}><span className="block rounded-xl border border-slate-200 bg-white p-3 text-sm leading-relaxed text-slate-700 shadow-lg">{children}</span></span>}
    </span>
  );
}

// The small round question mark behind a word.
export const What = ({ about, children }: { about: string; children: React.ReactNode }) => (
  <Hint className="align-middle" label={<span aria-label={`What does this mean: ${about}`} className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-200 text-[11px] font-semibold text-slate-600">?</span>}>{children}</Hint>
);
