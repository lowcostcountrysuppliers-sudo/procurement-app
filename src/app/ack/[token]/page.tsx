import type { Metadata } from "next";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/po";
import { PoDocument, loadPoDocument } from "@/components/po-document";
import { PrintButton } from "../../print/po/print-button";
import { acknowledgePo } from "../actions";

export const metadata: Metadata = { title: "Purchase order", robots: { index: false, follow: false } };

export default async function AckPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  const doc = token.length > 20 ? await loadPoDocument({ ackToken: token }) : null;
  if (!doc || doc.po.status === "CANCELLED") {
    return <main className="flex min-h-screen items-center justify-center p-6 text-slate-600">This link is no longer valid. A newer version of the order may have been sent to you.</main>;
  }
  const { po } = doc;
  const files = await db.poAttachment.findMany({ where: { poId: po.id }, select: { id: true, fileName: true } });
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto max-w-[210mm] space-y-4 print:hidden">
        {po.ackAt ? (
          <p className="rounded-xl bg-green-50 p-4 text-sm text-green-800">Thank you. This order was acknowledged on {formatDate(po.ackAt)} by {po.ackByName}.</p>
        ) : (
          <form action={acknowledgePo} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <p className="font-medium text-slate-900">{po.company.name} has sent you purchase order {po.number}. Please review and acknowledge it.</p>
            {error && <p className="text-red-700">Please enter your name.</p>}
            <input type="hidden" name="token" value={token} />
            <div className="flex flex-wrap gap-2">
              <input name="name" placeholder="Your name" required className="rounded-md border border-slate-300 px-3 py-2" />
              <input name="note" placeholder="Comment, e.g. confirmed delivery date (optional)" className="min-w-72 flex-1 rounded-md border border-slate-300 px-3 py-2" />
              <button className="rounded-md bg-green-700 px-4 py-2 font-medium text-white">Acknowledge order</button>
            </div>
          </form>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{files.map((f) => <a key={f.id} href={`/ack/${token}/files/${f.id}`} className="mr-3 text-blue-700 underline">{f.fileName}</a>)}</span>
          <PrintButton />
        </div>
      </div>
      <div className="mt-4 shadow print:mt-0 print:shadow-none"><PoDocument doc={doc} /></div>
    </div>
  );
}
