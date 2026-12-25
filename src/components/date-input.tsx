"use client";
import { useEffect, useRef, useState } from "react";
import { readTyped, showIso } from "@/lib/dates";

type Props = {
  name?: string; className: string; value?: string; defaultValue?: string; onValue?: (iso: string) => void;
  min?: string; max?: string; required?: boolean; disabled?: boolean; form?: string; title?: string; autoFocus?: boolean; "aria-label"?: string;
};

// A date field that shows day/month/year for everybody. The browser's own date field follows the browser language (month first in US English).
// The form gets the date as 2026-12-25, like from the browser's own field.
export function DateInput({ name, className, value, defaultValue = "", onValue, min, max, required, disabled, form, title, autoFocus, "aria-label": label }: Props) {
  const given = value ?? defaultValue, latest = useRef(given), field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(showIso(given)), [seen, setSeen] = useState(given);
  // A new date from outside (AI, "all lines", saved data) replaces the text. What someone is typing stays.
  if (given !== seen) { setSeen(given); if (given !== readTyped(text)) setText(showIso(given)); }
  const iso = readTyped(text);
  const problem = !text.trim() ? "" : !iso ? "Please enter the date as day/month/year, for example 25/12/2026."
    : min && iso < min ? `The date must be ${showIso(min)} or later.` : max && iso > max ? `The date must be ${showIso(max)} or earlier.` : "";

  useEffect(() => { latest.current = given; }, [given]);
  useEffect(() => { field.current?.setCustomValidity(problem); }, [problem]);
  // After a form is saved, React puts its fields back to their first value.
  useEffect(() => {
    const f = field.current?.form, back = () => setTimeout(() => setText(showIso(latest.current)));
    f?.addEventListener("reset", back);
    return () => f?.removeEventListener("reset", back);
  }, []);

  const change = (next: string) => {
    setText(next);
    if (readTyped(next) !== iso) onValue?.(readTyped(next));
  };
  const type = (next: string) => change(next.length > text.length && /^\d{2}(\/\d{2})?$/.test(next) ? `${next}/` : next.replace(/\/{2,}/g, "/"));

  return (
    <span className={`${className} inline-flex! items-center gap-1 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600 ${disabled ? "opacity-60" : ""}`}>
      <input ref={field} form={form} value={text} onChange={(e) => type(e.target.value)} onBlur={() => { const d = readTyped(text, true); if (d) change(showIso(d)); }}
        placeholder="dd/mm/yyyy" inputMode="numeric" autoComplete="off" maxLength={10} size={10} required={required} disabled={disabled} title={title} autoFocus={autoFocus} aria-label={label}
        className="min-w-0 flex-1 bg-transparent tabular-nums outline-none placeholder:text-slate-400" />
      {name && <input type="hidden" name={name} form={form} value={iso} disabled={disabled} />}
      {!disabled && (
        <span className="relative h-5 w-5 shrink-0 text-slate-500 hover:text-blue-700">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden className="h-5 w-5"><rect x="3" y="4.5" width="14" height="12.5" rx="2" /><path d="M3 8.5h14M7 2.5v3.5M13 2.5v3.5" /></svg>
          <input type="date" tabIndex={-1} aria-label="Choose from the calendar" value={iso} min={min} max={max} form=""
            onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* an older browser opens it by itself */ } }} onChange={(e) => change(e.target.value ? showIso(e.target.value) : "")}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </span>
      )}
    </span>
  );
}
