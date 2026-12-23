"use client";
import { useFormStatus } from "react-dom";

// A form button that shows "Working…" and blocks repeat clicks while the form is being saved.
export function SubmitButton({ children, className, name, value, title }: { children: React.ReactNode; className?: string; name?: string; value?: string; title?: string }) {
  const { pending, data } = useFormStatus();
  const mine = pending && (!name || data?.get(name) === value);
  return (
    <button name={name} value={value} title={title} disabled={pending} aria-busy={mine} className={`${className ?? ""} disabled:cursor-wait disabled:opacity-60`}>
      {mine ? "Working…" : children}
    </button>
  );
}
