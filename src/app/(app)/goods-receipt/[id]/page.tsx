import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { requireUser, hasPermission } from "@/lib/auth";
import { formatMoment } from "@/lib/dates";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/po";
import { canReceivePo, isAdminOf } from "@/lib/receipts";
import { takeBackReceipt } from "../actions";
import { card, Notice, qty } from "../ui";

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser(), { id } = await params, sp = await searchParams;
  const r = await db.goodsReceipt.findFirst({ where: { id, tenantId: user.tenantId }, include: { lines: { orderBy: { poLineNo: "asc" } }, files: { select: { id: true, poLineNo: true, fileName: true, mime: true } }, createdBy: true, po: { select: { id: true, number: true, buyerId: true, supplier: { select: { name: true } } } } } });
  if (!r || !(await canReceivePo(user, r.poId))) notFound();
  const mayUndo = !r.cancelledAt && (r.createdById === user.id || r.po.buyerId === user.id || isAdminOf(user, r.companyId)), notes = r.files.filter((f) => f.poLineNo === null);
  const file = (f: (typeof notes)[number]) => (
    <a key={f.id} href={`/goods-receipt/files/${f.id}`} target="_blank" rel="noreferrer" className="block w-32 text-xs text-blue-700 hover:underline">
      {/* eslint-disable-next-line @next/next/no-img-element -- private file behind a permission check, not a static asset */}
      {f.mime === "application/pdf" ? <span className="flex h-24 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 font-semibold">PDF</span> : <img src={`/goods-receipt/files/${f.id}`} alt={f.fileName} className="h-24 w-32 rounded-lg border border-slate-200 object-cover" />}
      <span className="mt-1 block truncate">{f.fileName}</span>
    </a>
  );
  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/goods-receipt?show=done" className="text-sm text-blue-700 hover:underline">← Received</Link>
      <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">{r.number}{r.cancelledAt && <span className="ml-3 rounded-full bg-slate-100 px-2.5 py-0.5 align-middle text-xs font-medium text-slate-600">Taken back</span>}</h1>
        <p className="text-sm text-slate-600">{r.po.supplier.name} · {hasPermission(user, "po.manage") ? <Link href={`/purchase-orders/${r.po.id}`} className="text-blue-700 hover:underline">{r.po.number}</Link> : r.po.number} · arrived {formatDate(r.receivedOn)}{r.deliveryNoteNo && ` · delivery note ${r.deliveryNoteNo}`}</p></div>
      <Notice msg={sp.msg} error={sp.error} />
      <section className={`${card} overflow-x-auto`}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>{["Item", "Arrived", "Damaged or wrong", "Good"].map((h) => <th key={h} className="border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{r.lines.map((l) => (
            <tr key={l.id} className="align-top"><td className="py-3 pr-4"><span className="block font-semibold text-slate-900">{l.description}</span><span className="text-slate-500">{l.itemNo ?? `Line ${l.poLineNo}`}</span></td>
              <td className="py-3 pr-4">{qty(l.quantity)} {l.uom}</td>
              <td className="py-3 pr-4">{Number(l.damaged) ? <><b className="text-amber-700">{qty(l.damaged)}</b> {l.reason}<span className="mt-2 flex flex-wrap gap-2">{r.files.filter((f) => f.poLineNo === l.poLineNo).map(file)}</span></> : "–"}</td>
              <td className="py-3 font-semibold text-green-700">{qty(Number(l.quantity) - Number(l.damaged))}</td></tr>
          ))}</tbody>
        </table>
      </section>
      {notes.length > 0 && <section className={card}><h2 className="mb-3 font-semibold text-slate-900">Delivery note</h2><div className="flex flex-wrap gap-3">{notes.map(file)}</div></section>}
      <p className="text-sm text-slate-500">Saved by {r.createdBy.name}, {formatMoment(r.createdAt)}.</p>
      {mayUndo && <form action={takeBackReceipt} className="flex flex-wrap items-center gap-3"><input type="hidden" name="id" value={r.id} /><SubmitButton className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Take back this receipt</SubmitButton><span className="text-sm text-slate-500">For a typing mistake. Then enter it again.</span></form>}
    </div>
  );
}
