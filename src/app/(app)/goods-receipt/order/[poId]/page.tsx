import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isoDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { isService } from "@/lib/invoice-match";
import { formatDate } from "@/lib/po";
import { arrivedOf, canReceivePo, lineKey } from "@/lib/receipts";
import { Notice } from "../../ui";
import { saveReceipt } from "../../actions";
import { ReceiveForm } from "./receive-form";

export default async function ReceivePage({ params, searchParams }: { params: Promise<{ poId: string }>; searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser(), { poId } = await params, { error } = await searchParams;
  if (!(await canReceivePo(user, poId))) redirect("/goods-receipt");
  const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, select: { id: true, number: true, status: true, sentAt: true, supplier: { select: { name: true } }, buyer: { select: { id: true, name: true } }, request: { select: { user: { select: { name: true } } } }, lines: { orderBy: { lineNo: "asc" } }, receipts: { where: { cancelledAt: null }, orderBy: { receivedOn: "asc" }, select: { id: true, number: true, receivedOn: true } } } });
  if (!po.sentAt || po.status === "CANCELLED") redirect(`/goods-receipt?error=${encodeURIComponent(`${po.number} was not sent to the supplier, so nothing can arrive.`)}`);
  const arrived = await arrivedOf(po.lines), service = po.lines.every((l) => isService(l.uom));
  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/goods-receipt" className="text-sm text-blue-700 hover:underline">← Goods receipt</Link>
      <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">{service ? "Confirm" : "Receive"} {po.number}</h1><p className="text-sm text-slate-600">{po.supplier.name} · ordered by {po.buyer.name}{po.request && ` · asked for by ${po.request.user.name}`}</p></div>
      <Notice error={error} />
      {po.status === "CLOSED" && <Notice error="This order is closed. Only add something here when it really arrived afterwards." />}
      {po.receipts.length > 0 && <p className="text-sm text-slate-600">Arrived before: {po.receipts.map((r, i) => <span key={r.id}>{i > 0 && ", "}<Link href={`/goods-receipt/${r.id}`} className="text-blue-700 hover:underline">{r.number}</Link> on {formatDate(r.receivedOn)}</span>)}</p>}
      <ReceiveForm action={saveReceipt} poId={po.id} service={service} today={isoDate(today())} buyer={po.buyer.id === user.id ? null : po.buyer.name}
        lines={po.lines.map((l) => ({ no: l.lineNo, itemNo: l.itemNo ?? l.supplierPartNo, description: l.description, uom: l.uom, ordered: Number(l.quantity), good: arrived.get(lineKey(po.id, l.lineNo))!.good, service: isService(l.uom) }))} />
    </div>
  );
}
