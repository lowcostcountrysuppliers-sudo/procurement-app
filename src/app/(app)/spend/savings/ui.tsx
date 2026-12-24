import { STEP_LABEL } from "@/lib/savings";
import type { SavingStep } from "@/generated/prisma/client";

const STYLE: Record<SavingStep, string> = { IDEA: "bg-slate-100 text-slate-700", IN_PROGRESS: "bg-amber-50 text-amber-800", AGREED: "bg-blue-50 text-blue-800", DONE: "bg-green-50 text-green-800", DROPPED: "bg-slate-100 text-slate-500 line-through" };
export const StepPill = ({ step }: { step: SavingStep }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STYLE[step]}`}>{step === "DONE" ? "✓ " : ""}{STEP_LABEL[step]}</span>;

// Achieved, agreed but not achieved yet, and what is still to find, as parts of the target.
export function TargetBar({ target, agreed, achieved, dark, className = "h-3" }: { target: number | null; agreed: number; achieved: number; dark?: boolean; className?: string }) {
  const full = Math.max(target ?? 0, agreed, achieved, 1), w = (v: number) => `${(Math.max(0, v) / full) * 100}%`;
  return (
    <span role="img" aria-label={target ? `${Math.round((achieved / target) * 100)}% achieved, ${Math.round((agreed / target) * 100)}% agreed` : "No target"} className={`flex w-full overflow-hidden rounded-full ${dark ? "bg-[#24477a]" : "bg-slate-200"} ${className}`}>
      <span className={dark ? "bg-[#00b894]" : "bg-blue-700"} style={{ width: w(achieved) }} /><span className={dark ? "bg-[#6aabf1]" : "bg-blue-300"} style={{ width: w(agreed - achieved) }} />
    </span>
  );
}
