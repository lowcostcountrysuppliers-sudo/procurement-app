"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

// The search field and the filters are one form. A tick or a choice in a list searches at once; prices with Enter or the button.
export function ShopForm({ children }: { children: React.ReactNode }) {
  const router = useRouter(), [pending, run] = useTransition();
  return (
    <form id="shop" aria-busy={pending} className="flex flex-wrap gap-2" action="/catalog/shop" onSubmit={(e) => {
      e.preventDefault();
      const q = new URLSearchParams([...new FormData(e.currentTarget)].filter(([, v]) => String(v).trim()).map(([k, v]) => [k, String(v)]));
      run(() => router.push(`/catalog/shop${q.size ? `?${q}` : ""}`, { scroll: false }));
    }} onChange={(e) => { const t = e.target as HTMLElement; if (t instanceof HTMLSelectElement) e.currentTarget.requestSubmit(); }}>{children}</form>
  );
}
export function ShopFilters({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={className} onChange={(e) => { const t = e.target; if (t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type === "checkbox")) (document.getElementById("shop") as HTMLFormElement).requestSubmit(); }}>{children}</div>;
}
