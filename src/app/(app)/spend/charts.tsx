import Link from "next/link";
import { LAND, MAP_HEIGHT, MAP_WIDTH, PLACES } from "@/lib/world-map";
import { countFor80 } from "@/lib/spend";
import { percent, short } from "./ui";

const n1 = (v: number) => Number(v.toFixed(1));

// ---- Dark band at the top of the overview ----
export type Point = { key: string; label: string; value: number; href: string };
export function Trend({ points, currency }: { points: Point[]; currency: string }) {
  const W = 360, H = 145, L = 26, R = 26, T = 30, B = 26;
  const max = Math.max(1, ...points.map((p) => p.value)), x = (i: number) => (points.length === 1 ? W / 2 : L + (i * (W - L - R)) / (points.length - 1)), y = (v: number) => T + (1 - Math.max(0, v) / max) * (H - T - B);
  const line = points.map((p, i) => `${i ? "L" : "M"}${n1(x(i))},${n1(y(p.value))}`).join("");
  const top = points.findIndex((p) => p.value === max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="group" aria-label="Spend over time">
      {points.length > 1 && <><path d={`${line}L${n1(x(points.length - 1))},${H - B}L${L},${H - B}Z`} className="fill-blue-900" /><path d={line} fill="none" strokeWidth="2.5" strokeLinejoin="round" className="stroke-blue-300" /></>}
      {points.map((p, i) => (
        <a key={p.key} href={p.href} aria-label={`${p.label}: ${short(p.value, currency)}`} className="group">
          <title>{`${p.label}: ${short(p.value, currency)}`}</title>
          <rect x={x(i) - (W - L - R) / Math.max(2, points.length) / 2} y="0" width={(W - L - R) / Math.max(2, points.length)} height={H} fill="transparent" />
          <circle cx={x(i)} cy={y(p.value)} r="4" strokeWidth="2" className="fill-white stroke-[#0c2a52] group-hover:fill-blue-300" />
          {(points.length <= 6 || i === top) && p.value > 0 && <text x={x(i)} y={y(p.value) - 10} textAnchor="middle" fontSize="11" fontWeight="600" className="fill-white">{short(p.value, currency).replace(/\.\d\d$/, "")}</text>}
          <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" className="fill-blue-200">{points.length > 6 ? p.label.slice(0, p.label.length === 4 && /\d/.test(p.label) ? 4 : 3) : p.label}</text>
        </a>
      ))}
    </svg>
  );
}

export function Ring({ share, label, note, href, color }: { share: number; label: string; note: string; href: string; color: string }) {
  const p = Math.round(Math.min(1, Math.max(0, share || 0)) * 100), len = 2 * Math.PI * 42;
  return (
    <Link href={href} className="flex w-28 flex-col items-center rounded-xl text-center hover:bg-white/5">
      <svg viewBox="0 0 100 100" className="w-24" role="img" aria-label={`${label}: ${p}%`}>
        <circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" className="stroke-[#24477a]" />
        {p > 0 && <circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" strokeLinecap="round" stroke={color} strokeDasharray={`${(p / 100) * len} ${len}`} transform="rotate(-90 50 50)" />}
        <text x="50" y="58" textAnchor="middle" fontSize="23" fontWeight="700" className="fill-white">{p}%</text>
      </svg>
      <span className="mt-1 text-sm font-semibold text-white">{label}</span><span className="text-xs text-blue-200">{note}</span>
    </Link>
  );
}

// ---- Cards with one message each ----
const TONE = { red: "bg-red-50 text-red-700", amber: "bg-amber-100 text-amber-800", green: "bg-emerald-50 text-emerald-700", blue: "bg-blue-50 text-blue-700" };
export type Message = { icon: string; tone: keyof typeof TONE; big: string; text: string; link: string; href: string; on?: boolean };
export function Messages({ items }: { items: Message[] }) {
  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${["", "lg:grid-cols-1", "lg:grid-cols-2", "lg:grid-cols-3", "lg:grid-cols-4", "lg:grid-cols-5"][items.length] ?? "lg:grid-cols-4"}`}>
      {items.map((m) => (
        <Link key={m.text} href={m.href} aria-current={m.on ? "true" : undefined} className={`flex flex-col items-start rounded-2xl border bg-white p-4 hover:border-blue-400 ${m.on ? "border-blue-600 ring-1 ring-blue-600" : "border-slate-200"}`}>
          <span aria-hidden className={`grid size-9 place-items-center rounded-lg text-lg font-bold ${TONE[m.tone]}`}>{m.icon}</span>
          <span className="mt-2 text-xl font-bold tracking-tight text-slate-900">{m.big}</span>
          <span className="mb-2 mt-0.5 text-sm text-slate-600">{m.text}</span>
          <span className="mt-auto text-sm font-semibold text-blue-700">{m.link} →</span>
        </Link>
      ))}
    </div>
  );
}

// ---- Boxes: a bigger box is more spend ----
type Box<T> = { item: T; x: number; y: number; w: number; h: number };
// Fills a rectangle with boxes that are as square as possible ("squarified treemap").
function squarify<T extends { value: number }>(items: T[], x: number, y: number, w: number, h: number): Box<T>[] {
  const sum = items.reduce((a, b) => a + b.value, 0), out: Box<T>[] = [];
  if (sum <= 0 || w <= 0 || h <= 0) return out;
  const area = (v: number) => (v / sum) * w * h;
  let rest = [...items].sort((a, b) => b.value - a.value), left = x, top = y, W = w, H = h;
  while (rest.length) {
    const side = Math.min(W, H);
    const worst = (row: T[]) => { const s = row.reduce((a, b) => a + area(b.value), 0); return Math.max(...row.map((r) => { const a = area(r.value); return Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)); })); };
    let n = 1;
    while (n < rest.length && worst(rest.slice(0, n + 1)) <= worst(rest.slice(0, n))) n++;
    const row = rest.slice(0, n), thick = row.reduce((a, b) => a + area(b.value), 0) / side;
    let at = 0;
    for (const item of row) {
      const long = area(item.value) / thick;
      out.push(W >= H ? { item, x: left, y: top + at, w: thick, h: long } : { item, x: left + at, y: top, w: long, h: thick });
      at += long;
    }
    if (W >= H) { left += thick; W -= thick; } else { top += thick; H -= thick; }
    rest = rest.slice(n);
  }
  return out;
}
export type Cell = { key: string; label: string; value: number; href?: string; group: string };
const GROUPS: Record<string, { label: string; box: string }> = {
  DIRECT: { label: "Direct", box: "bg-[#1b64be] hover:bg-[#1757ac] text-white" }, INDIRECT: { label: "Indirect", box: "bg-[#00806a] hover:bg-[#00705a] text-white" },
  OPEN: { label: "Not marked as direct or indirect", box: "bg-slate-600 hover:bg-slate-700 text-white" }, UNSORTED: { label: "Not sorted yet", box: "bg-[#6a4ce2] hover:bg-[#5a3dcb] text-white" },
};
// Every box has the number of its row in the list below, so small boxes without a name can be found too.
export function Treemap({ cells, list, currency }: { cells: Cell[]; list: Cell[]; currency: string }) {
  const W = 150, H = 96;
  const groups = Object.keys(GROUPS).map((key) => { const items = cells.filter((c) => c.group === key && c.value > 0); return { key, items, value: items.reduce((a, b) => a + b.value, 0) }; }).filter((g) => g.value > 0);
  const all = groups.reduce((a, g) => a + g.value, 0), number = new Map(list.map((c, i) => [c.key, i + 1]));
  const boxes = squarify(groups, 0, 0, W, H).flatMap((g) => squarify(g.item.items, g.x, g.y, g.w, g.h));
  return (
    <>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">{groups.map((g) => <span key={g.key}><span className={`mr-1.5 inline-block size-2.5 rounded-sm ${GROUPS[g.key].box}`} />{GROUPS[g.key].label}</span>)}</div>
      <div className="relative mt-3 h-80 overflow-hidden rounded-lg">
        {boxes.map(({ item, x, y, w, h }) => {
          const style = { left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${(w / W) * 100}%`, height: `${(h / H) * 100}%` }, big = w > 20 && h > 13, no = number.get(item.key);
          const body = <span className={`size-full overflow-hidden rounded-md ${big ? "block px-2.5 py-1.5" : "flex items-center justify-center text-xs font-semibold"} ${GROUPS[item.group].box}`}>{!big && w > 5 && h > 5 && no}{big && <><span className="line-clamp-2 break-words text-[13px] font-semibold leading-tight">{no ? `${no}. ` : ""}{item.label}</span><span className="block truncate text-sm font-bold">{short(item.value, currency)}</span></>}</span>;
          const title = `${item.label}: ${short(item.value, currency)}, ${Math.round((item.value / all) * 100)}%`;
          return item.href ? <Link key={item.key} href={item.href} title={title} aria-label={title} style={style} className="absolute p-px">{body}</Link> : <span key={item.key} title={title} style={style} className="absolute p-px">{body}</span>;
        })}
      </div>
      <CategoryRows cells={list.slice(0, 10)} from={1} all={all} currency={currency} />
      {list.length > 10 && <details><summary className="mt-2 w-fit cursor-pointer text-xs text-blue-700 hover:underline">Show {list.length - 10} more</summary><CategoryRows cells={list.slice(10)} from={11} all={all} currency={currency} /></details>}
    </>
  );
}
const CategoryRows = ({ cells, from, all, currency }: { cells: Cell[]; from: number; all: number; currency: string }) => (
  <ol className="mt-3 grid text-sm">
    {cells.map((c, i) => (
      <li key={c.key} className="min-w-0 border-t border-slate-100">
        <Link href={c.href ?? "#"} title={`${c.label}: ${short(c.value, currency)}`} className="flex items-center gap-2 py-1.5 hover:bg-slate-50">
          <span className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-xs font-semibold ${GROUPS[c.group].box}`}>{from + i}</span>
          <span className="min-w-0 flex-1 truncate text-slate-700">{c.label}</span>
          <span className="font-semibold tabular-nums text-slate-900">{short(c.value, currency)}</span><span className="w-9 text-right text-xs tabular-nums text-slate-500">{percent(c.value, all)}</span>
        </Link>
      </li>
    ))}
  </ol>
);

// ---- World map ----
export function SupplierMap({ places, currency }: { places: { code: string; name: string; value: number; low: boolean; href: string }[]; currency: string }) {
  const max = Math.max(1, ...places.map((p) => p.value));
  const dots = places.filter((p) => p.value > 0 && PLACES[p.code]).sort((a, b) => b.value - a.value);
  // Zooms in when all suppliers are close together, for example only in Europe.
  const xs = dots.map((d) => PLACES[d.code][0]), ys = dots.map((d) => PLACES[d.code][1]), ratio = MAP_WIDTH / MAP_HEIGHT;
  const w = dots.length ? Math.min(MAP_WIDTH, Math.max(150, (Math.max(...xs) - Math.min(...xs)) * 1.3, (Math.max(...ys) - Math.min(...ys)) * 1.4 * ratio)) : MAP_WIDTH, h = w / ratio;
  const keep = (v: number, size: number, full: number) => Math.min(Math.max(0, v - size / 2), full - size);
  const left = dots.length ? keep((Math.max(...xs) + Math.min(...xs)) / 2, w, MAP_WIDTH) : 0, top = dots.length ? keep((Math.max(...ys) + Math.min(...ys)) / 2, h, MAP_HEIGHT) : 0, unit = w / 440;
  return (
    <svg viewBox={`${n1(left)} ${n1(top)} ${n1(w)} ${n1(h)}`} className="mt-2 w-full" role="group" aria-label="Spend by supplier country">
      <path d={LAND} className="fill-slate-200" />
      {dots.map((d) => { const [x, y] = PLACES[d.code]; return <a key={d.code} href={d.href} aria-label={`${d.name}: ${short(d.value, currency)}`}><title>{`${d.name}: ${short(d.value, currency)}`}</title><circle cx={x} cy={y} r={Math.max(3.5, Math.sqrt(d.value / max) * 20) * unit} fill={d.low ? "#f47230" : "#257de0"} fillOpacity="0.8" stroke="#fff" strokeWidth={1.5 * unit} className="hover:[fill-opacity:1]" /></a>; })}
    </svg>
  );
}

// ---- How few suppliers make most of the spend ----
export function Concentration({ values, href }: { values: number[]; href: string }) {
  const sorted = values.filter((v) => v > 0).sort((a, b) => b - a), sum = sorted.reduce((a, b) => a + b, 0);
  if (sorted.length < 5) return <p className="mt-3 text-sm text-slate-500">This picture needs at least 5 suppliers.</p>;
  const share = sorted.reduce<number[]>((a, v) => [...a, (a.at(-1) ?? 0) + v / sum], []), at = countFor80(sorted);
  const W = 400, H = 300, L = 38, R = 8, T = 10, B = 38, x = (i: number) => L + (i / sorted.length) * (W - L - R), y = (v: number) => T + (1 - v) * (H - T - B);
  const step = Math.max(1, Math.floor(share.length / 150));
  const line = (n: number) => `M${x(0)},${y(0)}${share.slice(0, n).map((v, i) => (i % step && i !== n - 1 && i > 30 ? "" : `L${n1(x(i + 1))},${n1(y(v))}`)).join("")}`;
  return (
    <>
      <p className="text-sm text-slate-600"><Link href={href} className="font-semibold text-blue-700 hover:underline">{at} supplier{at === 1 ? "" : "s"}</Link> of {sorted.length} make{at === 1 ? "s" : ""} 80% of your spend.</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`${at} of ${sorted.length} suppliers make 80% of the spend`}>
        {[0, 0.5, 1].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-slate-200" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" className="fill-slate-500">{v * 100}%</text></g>)}
        <path d={`${line(share.length)}L${W - R},${y(0)}Z`} className="fill-blue-50" /><path d={`${line(at)}L${n1(x(at))},${y(0)}Z`} className="fill-blue-300" />
        <path d={line(share.length)} fill="none" strokeWidth="2.5" stroke="#257de0" />
        <circle cx={x(at)} cy={y(share[at - 1])} r="5.5" fill="#f47230" stroke="#fff" strokeWidth="2" />
        <text x={x(at) + (at / sorted.length > 0.6 ? -12 : 12)} y={y(share[at - 1]) + 18} textAnchor={at / sorted.length > 0.6 ? "end" : "start"} fontSize="12" fontWeight="600" className="fill-slate-900">{at} = 80%</text>
        <text x={x(0)} y={H - 20} fontSize="11" className="fill-slate-500">0</text><text x={W - R} y={H - 20} textAnchor="end" fontSize="11" className="fill-slate-500">{sorted.length}</text><text x={(W + L) / 2} y={H - 6} textAnchor="middle" fontSize="11" className="fill-slate-500">Number of suppliers, largest first</text>
      </svg>
      <Link href={href} className="mt-2 inline-block text-sm font-semibold text-blue-700 hover:underline">{at === 1 ? "Show this supplier" : `Show these ${at} suppliers`} →</Link>
    </>
  );
}

// ---- Small price line in a table ----
export function PriceLine({ prices, up }: { prices: { t: number; v: number }[]; up: boolean }) {
  const t0 = prices[0].t, t1 = Math.max(t0 + 1, prices[prices.length - 1].t), v = prices.map((p) => p.v), min = Math.min(...v), max = Math.max(...v), color = up ? "#dc3c3d" : "#008a17";
  const x = (t: number) => n1(4 + ((t - t0) / (t1 - t0)) * 92), y = (p: number) => n1(max === min ? 16 : 27 - ((p - min) / (max - min)) * 22);
  const last = prices[prices.length - 1];
  return <svg viewBox="0 0 104 32" className="h-8 w-26" aria-hidden><path d={prices.map((p, i) => (i ? `H${x(p.t)}V${y(p.v)}` : `M${x(p.t)},${y(p.v)}`)).join("")} fill="none" stroke={color} strokeWidth="2" /><circle cx={x(last.t)} cy={y(last.v)} r="3.5" fill={color} /></svg>;
}
export function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  if (values.length < 2) return null;
  return <svg viewBox="0 0 64 24" className="h-6 w-16" aria-hidden><path d={values.map((v, i) => `${i ? "L" : "M"}${n1(2 + (i * 60) / (values.length - 1))},${n1(22 - (Math.max(0, v) / max) * 20)}`).join("")} fill="none" strokeWidth="2" strokeLinejoin="round" className="stroke-slate-500" /></svg>;
}
export const Change = ({ percent }: { percent: number }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${Math.abs(percent) < 0.05 ? "bg-slate-100 text-slate-600" : percent > 0 ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>{Math.abs(percent) < 0.05 ? "" : percent > 0 ? "▲ " : "▼ "}{percent >= 0 ? "+" : "−"}{Math.abs(percent).toFixed(1)}%</span>;
