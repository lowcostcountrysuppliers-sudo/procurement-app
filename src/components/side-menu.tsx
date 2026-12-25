"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

// One line icons, 24 x 24.
const ICONS = {
  dashboard: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z",
  approvals: "M9 12l2 2 4-4M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  catalog: "M6 8h12l1 12H5L6 8zM9 8V7a3 3 0 0 1 6 0v1",
  orders: "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5",
  receipt: "M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9",
  contracts: "M4 20h16M5 16l9.5-9.5 3 3L8 19l-4 1zM13 8l3 3",
  suppliers: "M4 21V8l8-5 8 5v13M9 21v-6h6v6M9 10h.01M15 10h.01",
  evaluation: "M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z",
  invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  expenses: "M3 7h18v12H3zM3 11h18M7 15h3",
  spend: "M4 20h16M7 20v-7M12 20V5M17 20v-10",
  tickets: "M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 7v10",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  platform: "M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01",
} as const;
// On a low window the lines move closer together, so that Settings is visible without scrolling.
const LOW = "md:[@media(max-height:700px)]:py-1!";
export type MenuItem = { href: string; label: string; icon: keyof typeof ICONS; group: string; soon?: boolean };

const Icon = ({ d, className = "h-5 w-5" }: { d: string; className?: string }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`${className} shrink-0`}><path d={d} /></svg>;

// The left menu: groups, icons and a mark on the page you are on. On a computer it can be made narrow, on a phone it opens with a button.
export function SideMenu({ items, company, startNarrow }: { items: MenuItem[]; company: string; startNarrow: boolean }) {
  const path = usePathname(), [narrow, setNarrow] = useState(startNarrow), [open, setOpen] = useState(false);
  const groups = [...new Set(items.map((i) => i.group))], headings = items.length > 6; // a short menu needs no headings
  const toggle = () => {
    document.cookie = `menu=${narrow ? "wide" : "narrow"}; path=/; max-age=31536000; samesite=lax`;
    setNarrow(!narrow);
  };
  const wideOnly = narrow ? "md:sr-only" : "";
  return (
    <aside className={`border-b border-slate-200 bg-white md:sticky md:top-0 md:flex md:h-screen md:shrink-0 md:flex-col md:border-b-0 md:border-r ${narrow ? "md:w-16" : "md:w-60"}`}>
      <div className={`flex items-center gap-2.5 px-4 py-3 ${narrow ? "md:flex-col md:gap-1 md:px-2 md:py-2" : ""}`}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-700 text-sm font-bold text-white" aria-hidden="true">P</span>
        <div className={`min-w-0 flex-1 ${wideOnly}`}><p className="text-sm font-semibold leading-tight text-slate-900">Procurement</p><p className="truncate text-xs text-slate-500">{company}</p></div>
        <button type="button" onClick={toggle} title={narrow ? "Make the menu wide" : "Make the menu narrow"} aria-label={narrow ? "Make the menu wide" : "Make the menu narrow"} className="hidden h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 md:grid"><Icon d={narrow ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} className="h-4 w-4" /></button>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="menu" className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 md:hidden"><Icon d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} className="h-4 w-4" />Menu</button>
      </div>
      <nav id="menu" aria-label="Main menu" className={`${open ? "block" : "hidden"} px-2 pb-3 md:block md:pb-1 md:min-h-0 md:flex-1 md:overflow-y-auto`}>
        {groups.map((g, n) => (
          <div key={g} className={n && !headings ? "mt-0.5" : n ? "mt-2 md:[@media(max-height:700px)]:mt-1" : ""}>
            {headings && n > 0 && (narrow ? <hr className="mx-2 mb-1 hidden border-slate-200 md:block" /> : null)}
            {headings && g && <p className={`px-3 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${narrow ? "md:hidden" : ""}`}>{g}</p>}
            <ul className="space-y-0.5 md:[@media(max-height:700px)]:space-y-0">
              {items.filter((i) => i.group === g).map((i) => {
                const here = path === i.href || path.startsWith(`${i.href}/`), row = `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm md:py-1.5 ${LOW} ${narrow ? "md:justify-center md:px-0 md:py-2" : ""}`;
                return (
                  <li key={i.label}>
                    {i.soon ? <span title={narrow ? `${i.label}, coming soon` : undefined} className={`${row} cursor-default text-slate-400`}><Icon d={ICONS[i.icon]} /><span className={wideOnly}>{i.label}</span><span className={`ml-auto rounded-full bg-slate-100 px-2 text-xs text-slate-500 ${wideOnly}`}>soon</span></span>
                      : <Link href={i.href} onClick={() => setOpen(false)} aria-current={here ? "page" : undefined} title={narrow ? i.label : undefined} className={`${row} ${here ? "bg-blue-50 font-semibold text-blue-700" : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"}`}><span className={here ? "" : "text-slate-400"}><Icon d={ICONS[i.icon]} /></span><span className={wideOnly}>{i.label}</span></Link>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}
