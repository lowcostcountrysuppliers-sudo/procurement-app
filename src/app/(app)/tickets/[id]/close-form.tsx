"use client";

import { useState } from "react";
import { closeTicket, reopenTicket, writeMessage } from "../actions";
import { FILES, SendForm } from "../send-form";

const box = "block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal";
const blue = "rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60", white = "rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60";
const Id = ({ id }: { id: string }) => <input type="hidden" name="id" value={id} />;

// Below the messages: write, close, or open again.
export function Answer({ id, closed, canClose, notNeeded, canReopen, hears }: { id: string; closed: boolean; canClose: boolean; notNeeded: boolean; canReopen: boolean; hears: string }) {
  const [panel, setPanel] = useState<"" | "close" | "reopen">(""), [result, setResult] = useState("");
  if (panel === "close") return (
    <SendForm action={closeTicket} className="space-y-3 border-t border-slate-200 pt-4" buttons={(busy) => <div className="flex gap-3"><button disabled={busy} className={blue}>{busy ? "Closing…" : "Close ticket"}</button><button type="button" onClick={() => setPanel("")} className={white}>Cancel</button></div>}>
      <Id id={id} />
      <fieldset><legend className="text-sm font-medium text-slate-700">Is the problem solved?</legend>
        <div className="mt-1 flex gap-5 text-sm">{[["solved", "Solved"], ["not_solved", "Not solved"]].map(([v, l]) => <label key={v} className="flex items-center gap-2"><input type="radio" name="result" value={v} required checked={result === v} onChange={() => setResult(v)} className="h-4 w-4" />{l}</label>)}</div>
      </fieldset>
      <label className="block text-sm font-medium text-slate-700">{result === "not_solved" ? "Why could it not be solved?" : "What was the solution?"}<input name="solution" required maxLength={1000} autoFocus placeholder="One line is enough" className={`${box} mt-1`} /></label>
    </SendForm>
  );
  if (panel === "reopen") return (
    <SendForm action={reopenTicket} className="space-y-3 border-t border-slate-200 pt-4" buttons={(busy) => <div className="flex gap-3"><button disabled={busy} className={blue}>{busy ? "Opening…" : "Open again"}</button><button type="button" onClick={() => setPanel("")} className={white}>Cancel</button></div>}>
      <Id id={id} /><label className="block text-sm font-medium text-slate-700">What is still wrong?<input name="text" required maxLength={1000} autoFocus className={`${box} mt-1`} /></label>
    </SendForm>
  );
  return (
    <div className="space-y-3 border-t border-slate-200 pt-4">
      <SendForm key={hears} action={writeMessage} className="space-y-3" buttons={(busy) => (
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={busy} className={white}>{busy ? "Sending…" : "Send message"}</button>
          {canClose && <button type="button" onClick={() => setPanel("close")} className={blue}>Close ticket…</button>}
          {canReopen && <button type="button" onClick={() => setPanel("reopen")} className={blue}>Open again…</button>}
        </div>
      )}>
        <Id id={id} /><textarea name="text" rows={3} maxLength={5000} aria-label="Message" placeholder={closed ? "Write a message…" : "Write a message or an update…"} className={box} />
        <input type="file" name="files" accept={FILES} multiple aria-label="Photos or PDF files" className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium" />
      </SendForm>
      {hears && <p className="text-sm text-slate-500">{hears}</p>}
      {notNeeded && !closed && <SendForm action={closeTicket} buttons={(busy) => <button disabled={busy} className="text-sm font-medium text-blue-700 hover:underline">{busy ? "Closing…" : "I no longer need this, close it"}</button>}><Id id={id} /><input type="hidden" name="result" value="not_needed" /></SendForm>}
    </div>
  );
}
