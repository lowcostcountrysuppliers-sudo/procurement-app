import { db } from "@/lib/db";
import { formatDate, formatMoney } from "@/lib/po";
import { currentSigner } from "@/lib/contract-sign";
import { declineSigning, sendSignCode, signContract } from "../actions";
import { SignaturePad } from "./signature-pad";

export const metadata = { title: "Sign contract", robots: { index: false } };

export default async function SignPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ code?: string; error?: string; signed?: string; declined?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const s = token.length > 20 ? await db.contractSigner.findUnique({ where: { token }, include: { contract: { include: { company: true, supplier: true, signers: { orderBy: { order: "asc" } } } } } }) : null;
  const shell = (body: React.ReactNode) => <div className="min-h-screen bg-gradient-to-b from-indigo-50 to-slate-100 px-4 py-8"><div className="mx-auto max-w-3xl space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">{body}</div></div>;
  if (!s) return shell(<><h1 className="text-lg font-semibold">This link is not valid.</h1><p className="text-sm text-slate-600">Please ask the sender for a new link.</p></>);
  const c = s.contract;
  const v = await db.contractVersion.findFirst({ where: { contractId: c.id, versionNo: s.versionNo }, select: { text: true, fileName: true } });
  const cur = await currentSigner(c.id);
  const head = (
    <div className="flex items-start gap-4">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-lg font-semibold text-white">✍</div>
      <div>
        <p className="text-sm text-slate-500">{c.company.name} · Electronic signature</p>
        <h1 className="text-2xl font-semibold text-slate-900">{c.name}</h1>
        <p className="text-sm text-slate-600">{c.number} · {c.company.name} and {c.supplier.name}{c.startDate ? ` · from ${formatDate(c.startDate)}` : ""}{c.endDate ? ` to ${formatDate(c.endDate)}` : ""}{Number(c.totalValue) ? ` · ${formatMoney(c.totalValue, c.currencyCode)}` : ""}</p>
      </div>
    </div>
  );
  const signersList = (
    <ol className="flex flex-wrap gap-2 text-xs">
      {c.signers.filter((x) => !x.declinedAt || x.signedAt).map((x) => <li key={x.id} className={`rounded-full px-3 py-1 ${x.signedAt ? "bg-green-50 text-green-700" : x.id === cur?.id ? "bg-orange-50 text-orange-700" : "bg-slate-100 text-slate-500"}`}>{x.signedAt ? "✓" : x.order}. {x.name}{x.id === s.id ? " (you)" : ""}</li>)}
    </ol>
  );
  if (s.signedAt) {
    const allDone = c.status === "ACTIVE";
    return shell(<>{head}{sp.signed && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">Thank you, your signature is recorded.</p>}<p className="text-sm text-slate-700">You signed on {formatDate(s.signedAt)}. {allDone ? "Everyone has signed." : "We email you the signed PDF when everyone has signed."}</p>{signersList}{allDone && <a href={`/sign/${token}/download`} className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">Download the signed contract (PDF)</a>}</>);
  }
  if (s.declinedAt) return shell(<>{head}<p className="text-sm text-slate-700">{sp.declined ? "You declined to sign. The sender has been told." : "This signing request is no longer active."}</p></>);
  if (c.status !== "SIGNING") return shell(<>{head}<p className="text-sm text-slate-700">This contract is not waiting for signatures.</p></>);
  if (cur?.id !== s.id) return shell(<>{head}{signersList}<p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">It is not your turn yet: {cur?.name} signs first. We email you when it is your turn.</p></>);

  return shell(<>
    {head}
    {signersList}
    <div className="rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900"><b>👋 Hello {s.name}.</b> Please read the contract, then confirm with a code sent to {s.email} and sign.</div>
    {sp.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
    <section className="space-y-2">
      <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-900">1. Read the contract (version {s.versionNo})</h2><a href={`/sign/${token}/document`} className="text-sm text-blue-700 hover:underline">Download PDF</a></div>
      {v?.text ? <article className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-5 font-serif text-[15px] leading-7 text-slate-800">{v.text.replace(/^#+ /gm, "")}</article> : <p className="text-sm text-slate-600">Please download the PDF to read it.</p>}
    </section>
    {!sp.code ? (
      <form action={sendSignCode} className="space-y-2">
        <input type="hidden" name="token" value={token} />
        <h2 className="font-semibold text-slate-900">2. Confirm it is you</h2>
        <p className="text-sm text-slate-600">We send a 6-digit code to <b>{s.email}</b>.</p>
        <button className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">Send me the code</button>
      </form>
    ) : (
      <form action={signContract} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <div>
          <h2 className="font-semibold text-slate-900">2. Enter the code from your email</h2>
          <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required placeholder="123456" aria-label="Code" className="mt-1 w-40 rounded-lg border border-slate-300 px-3 py-2 text-center font-mono text-lg tracking-widest" />
          <span className="ml-3 text-xs text-slate-500">Not received? Check spam, or <a href={`/sign/${token}`} className="text-blue-700 hover:underline">ask for a new code</a>.</span>
        </div>
        <div>
          <h2 className="mb-1 font-semibold text-slate-900">3. Your signature</h2>
          <SignaturePad defaultName={s.name} />
        </div>
        <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" name="consent" className="mt-1" /> I have read the contract and agree to sign it electronically. My electronic signature has the same meaning as my handwritten signature.</label>
        <button className="rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-700">Sign the contract</button>
      </form>
    )}
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-500">I do not want to sign</summary>
      <form action={declineSigning} className="mt-2 flex gap-2">
        <input type="hidden" name="token" value={token} />
        <input name="reason" required placeholder="Reason" aria-label="Reason for declining" className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <button className="rounded-lg border border-red-300 px-3 py-2 text-red-700">Decline</button>
      </form>
    </details>
  </>);
}
