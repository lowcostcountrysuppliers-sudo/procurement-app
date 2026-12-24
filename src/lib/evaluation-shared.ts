// Vendor evaluation rules used by both the server and the forms.
import { addMonths } from "@/lib/dates";

export type Tone = "green" | "amber" | "red" | "none";
export const TONE_BOX: Record<Tone, string> = { green: "bg-green-600 text-white", amber: "bg-amber-500 text-white", red: "bg-red-600 text-white", none: "bg-slate-200 text-slate-600" };
export const TONE_TEXT: Record<Tone, string> = { green: "text-green-700", amber: "text-amber-600", red: "text-red-700", none: "text-slate-400" };
export const TONE_LABEL: Record<Tone, string> = { green: "Good", amber: "To watch", red: "Needs improvement", none: "" };

// Scores are from 1 to 10. Limits come from Settings.
export const scoreTone = (score: number | null | undefined, greenFrom: number, amberFrom: number): Tone =>
  score == null ? "none" : score >= greenFrom ? "green" : score >= amberFrom ? "amber" : "red";
// Questionnaire results are percentages.
export const percentTone = (p: number | null | undefined): Tone => (p == null ? "none" : p >= 75 ? "green" : p >= 50 ? "amber" : "red");

// Weighted average, one decimal.
export function weightedTotal(rows: { score: number; weight: number }[]) {
  const weights = rows.reduce((s, r) => s + r.weight, 0);
  if (!weights) return 0;
  return Math.round((rows.reduce((s, r) => s + r.score * r.weight, 0) / weights) * 10) / 10;
}

export type Period = { label: string; from: Date; to: Date };
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

// "2026" or "Q4 2026"
export function parsePeriod(label: string): Period | null {
  const m = /^(?:Q([1-4]) )?(20\d\d)$/.exec(label.trim());
  if (!m) return null;
  const y = Number(m[2]);
  if (!m[1]) return { label, from: utc(y, 0, 1), to: utc(y, 11, 31) };
  const q = Number(m[1]);
  return { label, from: utc(y, (q - 1) * 3, 1), to: utc(y, q * 3, 0) };
}

// Periods to choose from, newest first, and the one most people want now: last year during
// January to March (last quarter during a quarter's first two months), otherwise the current one.
export function periodOptions(kind: "year" | "quarter", now: Date) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  if (kind === "year") return { options: [y, y - 1, y - 2].map(String), suggested: String(m < 3 ? y - 1 : y) };
  const label = (d: Date) => `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
  const start = utc(y, Math.floor(m / 3) * 3, 1);
  const options = [0, 1, 2, 3, 4].map((i) => label(addMonths(start, -3 * i)));
  return { options, suggested: m % 3 < 2 ? options[1] : options[0] };
}

export type AuditState = "none" | "exempt" | "overdue" | "soon" | "planned";
export const AUDIT_LABEL: Record<AuditState, string> = { none: "Not planned", exempt: "No audit needed", overdue: "Overdue", soon: "Due soon", planned: "Planned" };
export const AUDIT_STYLE: Record<AuditState, string> = {
  none: "bg-slate-100 text-slate-600", exempt: "bg-slate-100 text-slate-500", overdue: "bg-red-50 text-red-700", soon: "bg-amber-50 text-amber-700", planned: "bg-green-50 text-green-700",
};
export function auditState(s: { plannedAuditDate: Date | null; auditExempt: boolean }, today: Date, soonDays: number): AuditState {
  if (!s.plannedAuditDate) return s.auditExempt ? "exempt" : "none";
  const left = (s.plannedAuditDate.getTime() - today.getTime()) / 86_400_000;
  return left < 0 ? "overdue" : left <= (soonDays || 30) ? "soon" : "planned";
}

// ---- Questionnaires ----
export type Question = { section: string; text: string; good: "yes" | "no" };
export type Answer = { a: "yes" | "no" | "na"; comment?: string };

export const asQuestions = (v: unknown): Question[] =>
  Array.isArray(v) ? v.filter((q) => q && typeof q.text === "string").map((q) => ({ section: String(q.section || "General"), text: q.text, good: q.good === "no" ? "no" : "yes" })) : [];
export const asAnswers = (v: unknown): Answer[] => (Array.isArray(v) ? (v as Answer[]) : []);

// Points of one answer: 100 for the good answer, 0 for the other, none for "not applicable".
export const answerPoints = (q: Question, a: Answer | undefined) => (!a || a.a === "na" ? null : a.a === q.good ? 100 : 0);

// Sections in the order they first appear, with the average of their answers. The total is the average of the sections.
export function questionnaireScore(questions: Question[], answers: Answer[]) {
  const names = [...new Set(questions.map((q) => q.section))];
  const avg = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
  const exact = names.map((name) => avg(questions.flatMap((q, i) => { const p = q.section === name ? answerPoints(q, answers[i]) : null; return p == null ? [] : [p]; })));
  const total = avg(exact.filter((x): x is number => x != null));
  return { sections: names.map((name, i) => ({ name, percent: exact[i] == null ? null : Math.round(exact[i]!) })), total: total == null ? null : Math.round(total) };
}
