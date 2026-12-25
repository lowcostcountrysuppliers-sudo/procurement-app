"use client";

import { useState } from "react";

// A picture from the supplier's website. When there is none, or it does not load, the first letter of the product stands in.
export function Picture({ src, name, className = "" }: { src: string | null; name: string; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 ${className}`}>
      {src && broken !== src ? (
        // The address is on the supplier's server, so the app cannot resize it.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain p-1 mix-blend-multiply" onError={() => setBroken(src)}
          // It can fail before the page is interactive.
          ref={(el) => { if (el?.complete && el.src && !el.naturalWidth && !el.src.endsWith(".svg")) setBroken(src); }} />
      ) : <span aria-hidden className="text-2xl font-semibold text-slate-400">{name.trim().slice(0, 1).toUpperCase()}</span>}
    </span>
  );
}
