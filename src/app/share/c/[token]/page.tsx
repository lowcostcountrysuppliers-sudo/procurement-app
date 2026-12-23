import { db } from "@/lib/db";
import { clauseTitles } from "@/lib/contracts";
import { formatDate } from "@/lib/po";
import { agreeSharedVersion, commentShared, uploadSharedVersion } from "../../actions";

export const metadata = { title: "Contract review", robots: { index: false } };

const MODE_TEXT: Record<string, { title: string; text: string }> = {
  pdf: { title: "Review only", text: "Please read the contract. You can send comments and confirm your agreement below." },
  locked: { title: "Locked Word file", text: "The Word file is protected: you can read it and add comments in Word, but not change the text. Upload it with your comments, or send comments below." },
  tracked: { title: "Word file with Track Changes", text: "You can edit the Word file. Every change is tracked automatically so we can see it. Upload your edited file below." },
  edit: { title: "Editable Word file", text: "You can edit the Word file. Please upload your edited version below. We compare it with the previous version." },
};

export default async function SharedContractPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string; uploaded?: string; agreed?: string; commented?: string; n?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const share = token.length > 20 ? await db.contractShare.findUnique({
    where: { token },
    include: { contract: { include: { company: true, supplier: true, versions: { orderBy: { versionNo: "desc" }, select: { versionNo: true, byName: true, createdAt: true, fileName: true, note: true, text: true } }, comments: { orderBy: { createdAt: "desc" }, take: 20 } } } },
  }) : null;
  const box = "mx-auto mt-10 max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm";
  if (!share || share.revokedAt) return <div className={box}><h1 className="text-lg font-semibold">This link is no longer active.</h1><p className="mt-2 text-sm text-slate-600">Please ask the sender for a new link.</p></div>;
  const c = share.contract;
  const closed = !["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "PENDING_APPROVAL", "APPROVED"].includes(c.status);
  const latest = c.versions[0];
  const mode = MODE_TEXT[share.mode] ?? MODE_TEXT.tracked;
  const supplier = share.role === "supplier";
  const agreedThis = !!c.supplierAgreedAt && c.agreedVersionNo === latest?.versionNo;
  const canAgree = supplier && !closed && latest && ["DRAFT", "NEGOTIATION", "REJECTED"].includes(c.status) && !agreedThis;
  const err = sp.error === "name" ? "Please enter your name." : sp.error === "closed" ? "This contract can no longer be changed." : sp.error;
  const input = "block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
  const step = (n: number, title: string) => <h2 className="flex items-center gap-2 font-semibold text-slate-900"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-xs text-white">{n}</span>{title}</h2>;
  let n = 0;
  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50 to-slate-100 px-4 py-8">
      <div className={`${box} mt-0 space-y-5`}>
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-lg font-semibold text-white">{c.company.name.slice(0, 1).toUpperCase()}</div>
          <div>
            <p className="text-sm text-slate-500">{c.company.name} · {share.role === "legal" ? "Legal review" : "Contract review"}</p>
            <h1 className="text-2xl font-semibold text-slate-900">{c.name}</h1>
            <p className="text-sm text-slate-600">{c.number} · {c.supplier.name}{c.startDate ? ` · from ${formatDate(c.startDate)}` : ""}{c.endDate ? ` to ${formatDate(c.endDate)}` : ""}</p>
          </div>
        </div>
        <div className="rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900"><b>👋 Hello{share.recipientName ? ` ${share.recipientName}` : ""}.</b> {mode.title}: {mode.text}</div>
        {sp.uploaded && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">Thank you. Your version was uploaded and {c.company.name} has been notified.</p>}
        {sp.agreed && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">Thank you. Your agreement to version {c.agreedVersionNo} is recorded and {c.company.name} has been notified.</p>}
        {sp.commented && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">Thank you. Your comment was sent.</p>}
        {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        {closed && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">This contract is closed for changes.</p>}

        <section className="space-y-2 rounded-xl border border-slate-200 p-4">
          {step(++n, "Download the latest version")}
          {latest ? (
            <p className="text-sm"><a href={`/share/c/${token}/download`} className="inline-block rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700">Download version {latest.versionNo} ({share.mode === "pdf" ? "PDF" : "Word"})</a>
              <span className="ml-3 text-slate-500">{formatDate(latest.createdAt)}</span></p>
          ) : <p className="text-sm text-slate-500">No document yet.</p>}
        </section>

        {!closed && share.mode !== "pdf" && (
          <form action={uploadSharedVersion} className="space-y-3 rounded-xl border border-slate-200 p-4">
            {step(++n, "Upload your edited version (if you made changes)")}
            <input type="hidden" name="token" value={token} />
            <input type="file" name="file" accept=".docx,.pdf,.txt" required aria-label="Your file" className="block text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" />
            <input name="name" required placeholder="Your name" aria-label="Your name" defaultValue={sp.n ?? share.recipientName ?? ""} className={input} />
            <textarea name="note" rows={2} placeholder="Note about your changes (optional)" aria-label="Note" className={input} />
            <button className="rounded-lg border border-indigo-300 bg-white px-4 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50">Upload my version</button>
          </form>
        )}

        {supplier && latest && (
          <section className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/50 p-4">
            {step(++n, `Agree the final text`)}
            {agreedThis ? <p className="text-sm text-teal-800">✓ Version {c.agreedVersionNo} was agreed by {c.supplierAgreedBy} on {formatDate(c.supplierAgreedAt)}.</p> : canAgree ? (
              <form action={agreeSharedVersion} className="space-y-2">
                <p className="text-sm text-slate-700">When you are happy with version {latest.versionNo}, confirm it here. {c.company.name} will then approve it internally and send it for signature.</p>
                <input type="hidden" name="token" value={token} /><input type="hidden" name="versionNo" value={latest.versionNo} />
                <input name="name" required placeholder="Your name" aria-label="Your name for agreement" defaultValue={sp.n ?? share.recipientName ?? ""} className={input} />
                <button className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700">We agree to version {latest.versionNo}</button>
              </form>
            ) : <p className="text-sm text-slate-600">Not possible at the moment.</p>}
          </section>
        )}

        {!closed && (
          <form action={commentShared} className="space-y-2 rounded-xl border border-slate-200 p-4">
            {step(++n, "Comments or questions")}
            <input type="hidden" name="token" value={token} />
            {clauseTitles(latest?.text).length > 0 && <select name="clause" aria-label="Clause" className={input}><option value="">General comment (not about one clause)</option>{clauseTitles(latest?.text).map((t) => <option key={t} value={t}>Clause: {t}</option>)}</select>}
            <textarea name="text" rows={3} required placeholder="Write your comment…" aria-label="Comment" className={input} />
            <input name="name" required placeholder="Your name" aria-label="Your name for comment" defaultValue={sp.n ?? share.recipientName ?? ""} className={input} />
            <button className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Send comment</button>
          </form>
        )}

        <section className="text-sm">
          <h2 className="font-semibold text-slate-900">History</h2>
          <ul className="mt-1 divide-y divide-slate-100">
            {c.versions.map((v) => <li key={v.versionNo} className="py-1.5 text-slate-600">Version {v.versionNo} · {v.byName} · {formatDate(v.createdAt)}</li>)}
            {c.comments.filter((m) => m.source !== "team").map((m) => <li key={m.id} className="py-1.5 text-slate-600">💬 {m.byName}: {m.text.slice(0, 200)}</li>)}
          </ul>
        </section>
      </div>
    </div>
  );
}
