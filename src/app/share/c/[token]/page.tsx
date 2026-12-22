import { db } from "@/lib/db";
import { formatDate } from "@/lib/po";
import { uploadSharedVersion } from "../../actions";

export const metadata = { title: "Contract review", robots: { index: false } };

export default async function SharedContractPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string; uploaded?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const share = token.length > 20 ? await db.contractShare.findUnique({
    where: { token },
    include: { contract: { include: { company: true, supplier: true, versions: { orderBy: { versionNo: "desc" }, select: { versionNo: true, byName: true, createdAt: true, fileName: true, note: true } } } } },
  }) : null;
  const box = "mx-auto mt-10 max-w-2xl rounded-xl border border-slate-200 bg-white p-6";
  if (!share || share.revokedAt) return <div className={box}><h1 className="text-lg font-semibold">This link is no longer active.</h1><p className="mt-2 text-sm text-slate-600">Please ask the sender for a new link.</p></div>;
  const c = share.contract;
  const closed = ["ENDED", "TERMINATED", "ACTIVE"].includes(c.status);
  const latest = c.versions[0];
  const err = sp.error === "name" ? "Please enter your name." : sp.error === "closed" ? "This contract can no longer be changed." : sp.error;
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8">
      <div className={`${box} mt-0 space-y-5`}>
        <div>
          <p className="text-sm text-slate-500">{c.company.name} · {share.role === "legal" ? "Legal review" : "Contract review"}</p>
          <h1 className="text-2xl font-semibold text-slate-900">{c.name}</h1>
          <p className="text-sm text-slate-600">{c.number} · {c.supplier.name}{c.startDate ? ` · from ${formatDate(c.startDate)}` : ""}{c.endDate ? ` to ${formatDate(c.endDate)}` : ""}</p>
        </div>
        {sp.uploaded && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Thank you. Your version was uploaded and {c.company.name} has been notified.</p>}
        {err && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        <section className="rounded-lg bg-slate-50 p-4">
          <h2 className="font-semibold text-slate-900">1. Download the latest version</h2>
          {latest ? (
            <p className="mt-2 text-sm"><a href={`/share/c/${token}/download`} className="rounded-md bg-blue-700 px-3 py-2 font-medium text-white hover:bg-blue-800">Download version {latest.versionNo}</a>
              <span className="ml-3 text-slate-500">{latest.fileName ?? "Word document"} · {formatDate(latest.createdAt)}</span></p>
          ) : <p className="text-sm text-slate-500">No document yet.</p>}
        </section>
        {!closed && (
          <form action={uploadSharedVersion} className="space-y-3 rounded-lg bg-slate-50 p-4">
            <h2 className="font-semibold text-slate-900">2. Upload your edited version (optional)</h2>
            <p className="text-sm text-slate-600">Please upload a Word file (.docx), ideally with Track Changes on. PDF is accepted too, but changes in a PDF cannot be compared automatically.</p>
            <input type="hidden" name="token" value={token} />
            <input type="file" name="file" accept=".docx,.pdf,.txt" required className="block text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" />
            <input name="name" required placeholder="Your name" aria-label="Your name" defaultValue={share.recipientName ?? ""} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
            <textarea name="note" rows={3} placeholder="Note about your changes (optional)" aria-label="Note" className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
            <button className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Upload my version</button>
          </form>
        )}
        <section className="text-sm">
          <h2 className="font-semibold text-slate-900">Versions</h2>
          <ul className="mt-1 divide-y divide-slate-100">{c.versions.map((v) => <li key={v.versionNo} className="py-1.5 text-slate-600">v{v.versionNo} · {v.byName} · {formatDate(v.createdAt)}{v.note ? ` · ${v.note}` : ""}</li>)}</ul>
        </section>
      </div>
    </div>
  );
}
