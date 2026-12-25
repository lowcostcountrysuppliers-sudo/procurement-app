import Link from "next/link";
import { DAY, duration } from "@/lib/ticket-rules";

// Opened and closed keep their colour in every chart; on the dark band they are a little lighter.
export const LIGHT = { opened: "#2a78d6", closed: "#1baf7a" }, DARK = { opened: "#3987e5", closed: "#00b894" };
export const WAITING = { open: "#c2410c", progress: "#eda100" };

export const Legend = ({ items, dark }: { items: [string, string][]; dark?: boolean }) => <p className={`flex flex-wrap gap-x-4 gap-y-1 text-xs ${dark ? "text-blue-100" : "text-slate-600"}`}>{items.map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}</p>;

export type Pair = { key: string; label: string; name: string; opened: number; closed: number; average: number | null; href: string; on?: boolean };
const HEIGHT = 110;
// Two columns per week or month. A click opens that week or month.
export function Pairs({ points, dark }: { points: Pair[]; dark?: boolean }) {
  const top = Math.max(1, ...points.flatMap((p) => [p.opened, p.closed])), color = dark ? DARK : LIGHT;
  return (
    <div>
      <ul className="flex">
        {points.map((p) => (
          <li key={p.key} className="min-w-0 flex-1 text-center text-[10px] sm:text-xs">
            <Link href={p.href} title={`${p.name}: ${p.opened} opened, ${p.closed} closed${p.average === null ? "" : `, ${duration(p.average)} on average`}`} aria-current={p.on ? "true" : undefined} className={`block rounded-t-lg ${dark ? "hover:bg-white/10" : "hover:bg-slate-50"}`}>
              <span className={`flex items-end justify-center gap-0.5 border-b ${dark ? "border-[#24477a]" : "border-slate-300"}`} style={{ height: HEIGHT + 20 }}>
                {(["opened", "closed"] as const).map((k) => <span key={k} className={`w-3.5 tabular-nums sm:w-5 ${dark ? "text-white" : "text-slate-700"}`}><span className="block">{p[k]}<span className="sr-only"> {k} </span></span><span aria-hidden className="block rounded-t" style={{ background: color[k], height: (p[k] / top) * HEIGHT }} /></span>)}
              </span>
              <span className={`mt-1.5 block whitespace-nowrap ${p.on ? `font-semibold ${dark ? "text-white" : "text-slate-900"}` : dark ? "text-blue-200" : "text-slate-500"}`}>{p.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Ring({ part, all, label, note, color }: { part: number; all: number; label: string; note: string; color: string }) {
  const share = all ? part / all : 0, p = Math.round(share * 100), len = 2 * Math.PI * 42;
  return (
    <div className="w-28 text-center">
      <svg viewBox="0 0 100 100" className="mx-auto w-24" role="img" aria-label={`${label}: ${all ? `${p}%` : "nothing closed"}`}>
        <circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" className="stroke-[#24477a]" />
        {part > 0 && <circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" strokeLinecap={share < 1 ? "round" : "butt"} stroke={color} strokeDasharray={`${share * len} ${len}`} transform="rotate(-90 50 50)" />}
        <text x="50" y="58" textAnchor="middle" fontSize="23" fontWeight="700" className="fill-white">{all ? `${p}%` : "–"}</text>
      </svg>
      <p className="mt-1 text-sm font-semibold">{label}</p><p className="text-xs text-blue-200">{note}</p>
    </div>
  );
}

// The average per week or month. Without a closed ticket there is no point, and the line has a gap.
export function AverageLine({ points }: { points: Pair[] }) {
  const W = 460, H = 190, L = 30, T = 30, B = 28, top = Math.max(DAY / 24, ...points.map((p) => p.average ?? 0));
  const x = (i: number) => L + (i * (W - 2 * L)) / Math.max(1, points.length - 1), y = (v: number) => T + (1 - v / top) * (H - T - B);
  const path = points.map((p, i) => (p.average === null ? "" : `${i && points[i - 1].average !== null ? "L" : "M"}${x(i).toFixed(1)},${y(p.average).toFixed(1)}`)).join("");
  const tiny = (ms: number) => duration(ms).replace(/ days?$/, " d").replace(/ hours?$/, " h").replace(/ minutes?$/, " min");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="group" aria-label="Average time to close">
      <line x1={L - 15} x2={W - L + 15} y1={H - B} y2={H - B} className="stroke-slate-300" />
      <path d={path} fill="none" strokeWidth="2" strokeLinejoin="round" stroke={LIGHT.closed} />
      {points.map((p, i) => <g key={p.key}><title>{`${p.name}: ${p.average === null ? "nothing closed" : `${duration(p.average)} on average, ${p.closed} closed`}`}</title>
        <rect x={x(i) - (W - 2 * L) / points.length / 2} y="0" width={(W - 2 * L) / points.length} height={H} fill="transparent" />
        {p.average !== null && <><circle cx={x(i)} cy={y(p.average)} r={p.on ? 6 : 4.5} strokeWidth="2" stroke="#fff" fill={LIGHT.closed} /><text x={x(i)} y={y(p.average) - 11} textAnchor="middle" fontSize="12" fontWeight={p.on ? 700 : 500} className="fill-slate-700">{tiny(p.average)}</text></>}
        <text x={x(i)} y={H - 9} textAnchor="middle" fontSize="12" fontWeight={p.on ? 700 : 400} className={p.on ? "fill-slate-900" : "fill-slate-500"}>{p.label}</text>
      </g>)}
    </svg>
  );
}

export type Row = { key: string; label: string; note?: string; value: number };
export function Bars({ rows, color }: { rows: Row[]; color: string }) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return <ul className="space-y-2.5 text-sm">{rows.map((r) => <li key={r.key} className="flex items-center gap-3" title={`${r.label}${r.note ? `, ${r.note}` : ""}: ${r.value}`}><span className="w-36 shrink-0 sm:w-44"><span className="block break-words text-slate-900">{r.label}</span>{r.note && <span className="block text-xs text-slate-500">{r.note}</span>}</span><span aria-hidden className="h-4 min-w-0 flex-1"><span className="block h-4 rounded-r" style={{ background: color, width: `${(r.value / top) * 100}%` }} /></span><span className="w-8 shrink-0 text-right font-semibold tabular-nums text-slate-900">{r.value}</span></li>)}</ul>;
}

// How many of the closed tickets were quick, and how many were slow.
export function speed(times: number[]): Row[] {
  const steps: [string, number][] = [["Less than 1 day", 1], ["1 to 2 days", 2], ["2 to 5 days", 5], ["5 to 10 days", 10], ["More than 10 days", Infinity]];
  return steps.map(([label, to], i) => ({ key: label, label, value: times.filter((t) => t < to * DAY && t >= (i ? steps[i - 1][1] : 0) * DAY).length }));
}

// One bar in two parts: not started and in progress.
export function Waiting({ open, progress, top, thick }: { open: number; progress: number; top: number; thick?: boolean }) {
  return <span aria-hidden className={`flex gap-0.5 ${thick ? "h-6" : "h-4"}`}>{([[open, WAITING.open], [progress, WAITING.progress]] as const).filter(([v]) => v > 0).map(([v, c]) => <span key={c} className="block rounded-sm" style={{ background: c, width: `${(v / Math.max(1, top)) * 100}%` }} />)}</span>;
}
