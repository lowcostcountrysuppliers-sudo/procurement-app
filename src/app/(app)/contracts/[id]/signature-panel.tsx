import { contractAction } from "../actions";
import { DateInput } from "@/components/date-input";
import { formatDate, isoDate } from "@/lib/po";

type Signer = { id: string; order: number; side: string; name: string; email: string; title: string | null; signedAt: Date | null; declinedAt: Date | null; declineReason: string | null; signatureKind: string | null };
type C = { id: string; status: string; signedAt: Date | null; supplier: { name: string; email: string | null; contactName?: string | null }; owner: { name: string; email: string }; signers: Signer[] };

const ic = "rounded-lg border border-slate-300 px-2 py-1.5 text-sm";

export function SignaturePanel({ contract: c, manage, signedVersionNo }: { contract: C; manage: boolean; signedVersionNo?: number }) {
  const live = c.signers.filter((s) => !s.declinedAt || s.signedAt);
  const declined = c.signers.find((s) => s.declinedAt && !s.declineReason?.startsWith("Cancelled"));
  const current = live.find((s) => !s.signedAt);
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-900">Signature</h2>
        {c.status === "ACTIVE" && c.signedAt && <span className="flex items-center gap-3">{signedVersionNo && <a href={`/contracts/${c.id}/versions/${signedVersionNo}`} className="text-xs font-medium text-blue-700 hover:underline">Download signed PDF</a>}<span className="rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-medium text-green-700">Signed {formatDate(c.signedAt)}</span></span>}
      </div>

      {live.length > 0 && (
        <ol className="flex items-start">
          {live.map((s, i) => {
            const state = s.signedAt ? "signed" : s === current && c.status === "SIGNING" ? "now" : "later";
            return (
              <li key={s.id} className="relative flex flex-1 flex-col items-center text-center">
                {i > 0 && <span className={`absolute right-1/2 top-5 h-0.5 w-full -translate-y-1/2 ${live[i - 1].signedAt ? "bg-green-500" : "bg-slate-200"}`} />}
                <span className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-full font-semibold ${state === "signed" ? "bg-green-600 text-white" : state === "now" ? "bg-orange-500 text-white ring-4 ring-orange-100" : "border-2 border-slate-300 bg-white text-slate-400"}`}>{state === "signed" ? "✓" : state === "now" ? "✍" : s.order}</span>
                <span className="mt-2 font-semibold text-slate-900">{s.name}</span>
                <span className="text-xs text-slate-500">{s.side === "supplier" ? "Supplier" : "Your company"}{s.title ? ` · ${s.title}` : ""}</span>
                <span className={`text-xs ${state === "now" ? "text-orange-600" : "text-slate-500"}`}>{s.signedAt ? `Signed ${formatDate(s.signedAt)}` : state === "now" ? "Waiting to sign" : "Not started"}</span>
              </li>
            );
          })}
        </ol>
      )}
      {declined && c.status !== "SIGNING" && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{declined.name} declined to sign{declined.declineReason ? `: “${declined.declineReason}”` : ""}.</p>}

      {manage && c.status === "SIGNING" && (
        <div className="flex flex-wrap gap-2">
          <form action={contractAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="resend_signature" /><button className="rounded-lg border border-slate-300 px-3 py-2">Send reminder to {current?.name ?? "signer"}</button></form>
          <form action={contractAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="cancel_signature" /><button className="rounded-lg px-3 py-2 text-red-600 hover:bg-red-50">Cancel signing</button></form>
        </div>
      )}

      {!manage && c.status === "APPROVED" && <p className="text-slate-600">The contract owner sends it for signature.</p>}

      {manage && c.status === "APPROVED" && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <form action={contractAction} className="min-w-0 space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4">
            <input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="send_signature" />
            <p className="font-medium text-indigo-900">✍ Send for e-signature</p>
            <p className="text-xs text-slate-600">Signers sign one after another, in this order. Each gets an email link and confirms with a code sent to their email.</p>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="grid grid-cols-2 gap-1 sm:grid-cols-[8.75rem_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)]">
                <select name={`s_side_${i}`} defaultValue={i === 1 || i === 3 ? "company" : "supplier"} aria-label={`Signer ${i + 1} side`} className={`${ic} w-full min-w-0`}><option value="supplier">Supplier</option><option value="company">Our company</option></select>
                <input name={`s_name_${i}`} placeholder={i < 2 ? "Name" : "Name (optional)"} defaultValue={i === 1 ? c.owner.name : ""} aria-label={`Signer ${i + 1} name`} className={`${ic} w-full min-w-0`} />
                <input name={`s_email_${i}`} type="email" placeholder="Email" defaultValue={i === 0 ? c.supplier.email ?? "" : i === 1 ? c.owner.email : ""} aria-label={`Signer ${i + 1} email`} className={`${ic} w-full min-w-0`} />
                <input name={`s_title_${i}`} placeholder="Title, e.g. Director" aria-label={`Signer ${i + 1} title`} className={`${ic} w-full min-w-0`} />
              </div>
            ))}
            <button className="rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700">Send for signature</button>
          </form>
          <form action={contractAction} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-4">
            <input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="activate" />
            <p className="font-medium text-slate-900">Or: signed on paper / another tool</p>
            <label className="block text-xs text-slate-600">Signed on<DateInput name="signedAt" defaultValue={isoDate(new Date())} className={`${ic} mt-1 block`} /></label>
            <label className="block text-xs text-slate-600">Signed copy (optional)<input type="file" name="file" accept=".pdf,.docx" className="mt-1 block w-full max-w-full text-sm" /></label>
            <button className="rounded-lg border border-slate-300 px-3 py-2">Mark as signed and active</button>
          </form>
        </div>
      )}
      {!live.length && !["APPROVED", "SIGNING", "ACTIVE"].includes(c.status) && <p className="text-slate-500">{manage ? "After approval you can send it for e-signature here." : "After approval, the contract owner sends it for signature."}</p>}
    </section>
  );
}
