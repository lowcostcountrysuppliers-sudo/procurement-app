import type { SubState } from "@/lib/subscription";

export const STATE_LABEL: Record<SubState, string> = { OWN: "Own company", TRIAL: "Free trial", PAID: "Paying", EXPIRED: "Ended", LOCKED: "Locked", SUSPENDED: "Paused" };
const STYLE: Record<SubState, string> = {
  OWN: "bg-slate-100 text-slate-700", TRIAL: "bg-blue-50 text-blue-700", PAID: "bg-green-50 text-green-700", EXPIRED: "bg-amber-50 text-amber-800", LOCKED: "bg-red-50 text-red-700", SUSPENDED: "bg-red-50 text-red-700",
};
export function StateBadge({ state }: { state: SubState }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STYLE[state]}`}>{STATE_LABEL[state]}</span>;
}
