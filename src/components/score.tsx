import { TONE_BOX, TONE_TEXT, type Tone } from "@/lib/evaluation-shared";

// The big ring with a score in the middle. value is 0 to 1.
export function ScoreRing({ value, label, tone, caption }: { value: number | null; label: string; tone: Tone; caption?: string }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 128 128" className={`h-32 w-32 ${TONE_TEXT[tone]}`} role="img" aria-label={`Score ${label}`}>
        <circle cx="64" cy="64" r={r} fill="none" strokeWidth="13" className="stroke-slate-100" />
        {value != null && value > 0 && <circle cx="64" cy="64" r={r} fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeDasharray={`${Math.min(1, value) * c} ${c}`} transform="rotate(-90 64 64)" />}
        <text x="64" y="72" textAnchor="middle" fill="currentColor" className="text-[25px] font-bold">{label}</text>
      </svg>
      {caption && <span className={`text-xs font-medium ${TONE_TEXT[tone]}`}>{caption}</span>}
    </div>
  );
}

export const ScoreBox = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => (
  <span className={`flex min-h-11 w-16 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tabular-nums ${TONE_BOX[tone]}`}>{children}</span>
);
