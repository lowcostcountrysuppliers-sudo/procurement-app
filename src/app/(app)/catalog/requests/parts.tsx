import type { progress } from "@/lib/requests";

const TONE: Record<string, string> = { amber: "bg-amber-100 text-amber-800", blue: "bg-blue-100 text-blue-800", green: "bg-green-100 text-green-800", red: "bg-red-50 text-red-700 ring-1 ring-red-200", grey: "bg-slate-100 text-slate-600" };
export const Tag = ({ p }: { p: ReturnType<typeof progress> }) => <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${TONE[p.tone]}`}>{p.tag}</span>;

export function Steps({ p }: { p: ReturnType<typeof progress> }) {
  return p.steps && (
    <ol className="mt-4 grid grid-cols-4 gap-1.5 text-xs">
      {p.steps.map((s) => <li key={s.label}><span className={`block h-1.5 rounded-full ${s.done ? "bg-blue-700" : "bg-slate-200"}`} /><span className={`mt-1.5 block ${s.done ? "text-slate-900" : "text-slate-500"}`}>{s.done && <span className="sr-only">Done: </span>}{s.label}</span></li>)}
    </ol>
  );
}
