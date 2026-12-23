type Task = { id: string; stepNo: number; label: string; status: string; decidedAt: Date | null; decidedById: string | null; comment: string | null; createdAt: Date };
type StepState = "approved" | "rejected" | "pending" | "waiting" | "skipped";
type Step = { no: number; label: string; state: StepState; at: Date | null; by: string | null; comment: string | null; since: Date | null };

const ageDays = (d: Date) => Math.max(0, Math.floor((Date.now() - d.getTime()) / 86_400_000));
const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function approvalSteps(tasks: Task[], names: Record<string, string> = {}): Step[] {
  const nos = [...new Set(tasks.map((t) => t.stepNo))].sort((a, b) => a - b);
  const steps: Step[] = [];
  let prevDone: Date | null = tasks.length ? tasks.reduce((m, t) => (t.createdAt < m ? t.createdAt : m), tasks[0].createdAt) : null;
  let activeFound = false;
  for (const no of nos) {
    const ts = tasks.filter((t) => t.stepNo === no);
    const rej = ts.find((t) => t.status === "REJECTED");
    const app = ts.find((t) => t.status === "APPROVED");
    const pending = ts.some((t) => t.status === "PENDING");
    const label = [...new Set(ts.map((t) => t.label))].join(" / ");
    let state: StepState;
    if (rej) state = "rejected";
    else if (app && !pending) state = "approved";
    else if (pending && !activeFound) { state = "pending"; activeFound = true; }
    else if (pending) state = "waiting";
    else state = "skipped";
    const d = rej ?? app;
    steps.push({ no, label, state, at: d?.decidedAt ?? null, by: d?.decidedById ? names[d.decidedById] ?? null : null, comment: d?.comment ?? null, since: state === "pending" ? prevDone : null });
    if (d?.decidedAt) prevDone = d.decidedAt;
  }
  return steps;
}

const CIRCLE: Record<StepState, string> = {
  approved: "bg-green-600 text-white", rejected: "bg-red-600 text-white", pending: "bg-orange-500 text-white ring-4 ring-orange-100",
  waiting: "bg-white text-slate-400 border-2 border-slate-300", skipped: "bg-slate-200 text-slate-400",
};
const ICON: Record<StepState, string> = { approved: "✓", rejected: "✕", pending: "⏳", waiting: "↻", skipped: "–" };

// Horizontal approval progress: ✓ Legal → ⏳ Finance (pending 1 day) → Sales, with a progress bar.
export function ApprovalStepper({ tasks, names = {}, title = "Approvals", bare = false, waitingFor }: { tasks: Task[]; names?: Record<string, string>; title?: string; bare?: boolean; waitingFor?: string[] }) {
  const steps = approvalSteps(tasks, names);
  if (!steps.length) return null;
  const done = steps.filter((s) => s.state === "approved").length;
  const next = steps.find((s) => s.state === "pending");
  const rejected = steps.find((s) => s.state === "rejected");
  return (
    <div className={bare ? "" : "rounded-2xl border border-slate-200 bg-white p-5"}>
      {title && <p className="mb-4 text-sm font-semibold text-slate-900">{title}</p>}
      <ol className="flex items-start">
        {steps.map((s, i) => (
          <li key={s.no} className="relative flex flex-1 flex-col items-center text-center">
            {i > 0 && <span className={`absolute right-1/2 top-5 h-0.5 w-full -translate-y-1/2 ${steps[i - 1].state === "approved" ? "bg-green-500" : "bg-slate-200"}`} />}
            <span className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-full text-base font-semibold ${CIRCLE[s.state]}`}>{ICON[s.state]}</span>
            <span className="mt-2 text-sm font-semibold text-slate-900">{s.label}</span>
            <span className={`text-xs ${s.state === "pending" ? "text-orange-600" : s.state === "rejected" ? "text-red-600" : "text-slate-500"}`}>
              {s.state === "approved" && `Approved${s.by ? ` by ${s.by}` : ""}${s.at ? ` · ${fmt(s.at)}` : ""}`}
              {s.state === "rejected" && `Rejected${s.by ? ` by ${s.by}` : ""}${s.at ? ` · ${fmt(s.at)}` : ""}`}
              {s.state === "pending" && `Pending${s.since ? ` · ${ageDays(s.since) === 0 ? "today" : `${ageDays(s.since)} day${ageDays(s.since) > 1 ? "s" : ""}`}` : ""}`}
              {s.state === "waiting" && "Not started"}
              {s.state === "skipped" && "Not needed"}
            </span>
            {s.state === "pending" && waitingFor && <span className="mt-0.5 max-w-[14rem] text-xs text-slate-500">{waitingFor.length ? `Emailed to ${waitingFor.join(", ")}` : "Nobody can approve this step yet. Give a user this role in Settings → Users."}</span>}
            {s.comment && <span className="mt-0.5 max-w-[12rem] truncate text-xs italic text-slate-500" title={s.comment}>“{s.comment}”</span>}
          </li>
        ))}
      </ol>
      <div className="mt-5 h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${rejected ? "bg-red-500" : "bg-green-500"}`} style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <div className="mt-2 flex justify-between text-xs text-slate-600">
        <span>{done} of {steps.length} approvals complete</span>
        <span className="font-medium">{rejected ? `Rejected at ${rejected.label}` : next ? `Next: ${next.label}` : done === steps.length ? "Fully approved" : ""}</span>
      </div>
    </div>
  );
}

// Small version for lists: dots and "1/3 · Next: Finance".
export function ApprovalMini({ tasks }: { tasks: Task[] }) {
  const steps = approvalSteps(tasks);
  if (!steps.length) return null;
  const done = steps.filter((s) => s.state === "approved").length;
  const next = steps.find((s) => s.state === "pending");
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      {steps.map((s) => <span key={s.no} title={s.label} className={`h-2.5 w-2.5 rounded-full ${s.state === "approved" ? "bg-green-500" : s.state === "pending" ? "bg-orange-500" : s.state === "rejected" ? "bg-red-500" : "bg-slate-300"}`} />)}
      <span>{done}/{steps.length}{next ? ` · Next: ${next.label}` : ""}{next?.since ? ` · ${ageDays(next.since)}d` : ""}</span>
    </span>
  );
}
