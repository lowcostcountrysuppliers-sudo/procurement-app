import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isService } from "@/lib/invoice-match";
import { formatDate } from "@/lib/po";
import { arrivedOf, canReceive, lineKey, needsReceipt, ON_ITS_WAY, receivable } from "@/lib/receipts";
import type { Prisma } from "@/generated/prisma/client";
import { Bar, card, Expected, Notice, primary, qty, ReceiptTabs, secondary } from "./ui";

export default async function GoodsReceiptPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser(), sp = await searchParams, q = (sp.q ?? "").trim().slice(0, 100), done = sp.show === "done";
  if (!(await canReceive(user))) redirect("/dashboard");
  const c = { contains: q, mode: "insensitive" as const };
  const found: Prisma.PurchaseOrderWhereInput = q ? { OR: [{ number: c }, { supplier: { name: c } }, { lines: { some: { OR: [{ itemNo: c }, { supplierPartNo: c }, { description: c }] } } }] } : {};
  const pos = await db.purchaseOrder.findMany({
    where: { AND: [receivable(user), ON_ITS_WAY, { noMoreAt: null }] }, take: 1000, orderBy: { orderDate: "asc" },
    select: { id: true, number: true, supplier: { select: { name: true } }, request: { select: { user: { select: { id: true, name: true } } } }, company: { select: { invoiceSettings: true } }, lines: { orderBy: { lineNo: "asc" }, select: { poId: true, lineNo: true, quantity: true, uom: true, description: true, dueDate: true, deliveredOn: true, itemNo: true, supplierPartNo: true } } },
  });
  const arrived = await arrivedOf(pos.flatMap((p) => p.lines));
  const open = pos.flatMap((p) => {
    const lines = p.lines.filter((l) => needsReceipt(p.company.invoiceSettings ?? { receiptGoods: true, receiptServices: true }, l.uom)).map((l) => ({ ...l, q: Number(l.quantity), good: arrived.get(lineKey(p.id, l.lineNo))!.good }));
    const left = lines.filter((l) => l.good < l.q - 1e-6);
    if (!left.length) return [];
    const due = left.reduce<Date | null>((a, l) => (l.dueDate && (!a || l.dueDate < a) ? l.dueDate : a), null);
    return [{ ...p, lines, due, service: left.every((l) => isService(l.uom)), sameUnit: new Set(lines.map((l) => l.uom)).size === 1, good: lines.reduce((a, l) => a + Math.min(l.good, l.q), 0), all: lines.reduce((a, l) => a + l.q, 0), share: lines.reduce((a, l) => a + Math.min(1, l.good / l.q), 0) / lines.length }];
  }).sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
  const low = q.toLowerCase(), rows = open.filter((p) => !q || [p.number, p.supplier.name, ...p.lines.flatMap((l) => [l.itemNo, l.supplierPartNo, l.description])].some((x) => x?.toLowerCase().includes(low)));
  const receipts = done ? await db.goodsReceipt.findMany({ where: { po: { is: { AND: [receivable(user), found] } } }, orderBy: [{ receivedOn: "desc" }, { createdAt: "desc" }], take: 200, include: { lines: true, createdBy: { select: { name: true } }, po: { select: { number: true, supplier: { select: { name: true } } } } } }) : [];

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Goods receipt</h1><p className="text-sm text-slate-600">What should arrive, and what has arrived.</p></div>
        <form className="flex w-full gap-2 sm:w-auto" role="search">{done && <input type="hidden" name="show" value="done" />}<input name="q" type="search" defaultValue={q} placeholder="Search PO number, supplier or item" aria-label="Search" className="min-w-0 flex-1 rounded-lg sm:w-72 sm:flex-none border border-slate-300 bg-white px-3 py-2 text-sm" /><button className={secondary}>Search</button></form>
      </div>
      <Notice msg={sp.msg} error={sp.error} />
      <ReceiptTabs active={done ? "done" : "open"} open={open.length} />
      <section className={`${card} overflow-x-auto`}>
        {done ? (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500"><tr>{["Receipt", "Arrived on", "Order", "Items", "Received by"].map((h) => <th key={h} className="whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {receipts.map((r) => {
                const bad = r.lines.filter((l) => Number(l.damaged) > 0).length;
                return (
                  <tr key={r.id} className={r.cancelledAt ? "text-slate-400" : ""}>
                    <td className="py-3 pr-4"><Link href={`/goods-receipt/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.number}</Link>{r.cancelledAt && <span className="block text-xs">Taken back</span>}</td>
                    <td className="whitespace-nowrap py-3 pr-4">{formatDate(r.receivedOn)}</td>
                    <td className="py-3 pr-4"><span className="block font-semibold text-slate-900">{r.po.supplier.name}</span><span className="text-slate-500">{r.po.number}</span></td>
                    <td className="py-3 pr-4">{r.lines.length === 1 ? `${qty(r.lines[0].quantity)} ${r.lines[0].uom} ${r.lines[0].description}` : `${r.lines.length} items`}{bad > 0 && <span className="ml-2 inline-block rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Damaged or wrong</span>}</td>
                    <td className="py-3">{r.createdBy.name}</td>
                  </tr>
                );
              })}
              {!receipts.length && <tr><td colSpan={5} className="py-10 text-center text-slate-500">{q ? "Nothing found." : "Nothing was received yet."}</td></tr>}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500"><tr>{["Order", "Expected", "Items", "Arrived so far", ""].map((h, i) => <th key={i} className="whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((p, i) => (
                <tr key={p.id} className="align-top">
                  <td className="py-3 pr-4"><span className="block font-semibold text-slate-900">{p.supplier.name}</span><span className="text-slate-500">{p.number}{p.request && ` · asked for by ${p.request.user.id === user.id ? "you" : p.request.user.name}`}{p.service && " · service"}</span></td>
                  <td className="whitespace-nowrap py-3 pr-4"><Expected date={p.due} /></td>
                  <td className="py-3 pr-4">{p.lines.length === 1 ? p.lines[0].description : `${p.lines.length} items`}</td>
                  <td className="py-3 pr-4">{p.good === 0 ? <span>{p.service ? "Not confirmed" : "Nothing yet"}</span> : <>{p.sameUnit ? `${qty(p.good)} of ${qty(p.all)} ${p.lines[0].uom}` : `${p.lines.filter((l) => l.good >= l.q - 1e-6).length} of ${p.lines.length} items complete`}<Bar part={p.share} /></>}</td>
                  <td className="py-2.5 text-right"><Link href={`/goods-receipt/order/${p.id}`} className={i === 0 ? primary : secondary}>{p.service ? "Confirm service" : "Receive"}</Link></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={5} className="py-10 text-center text-slate-500">{q ? "Nothing found. Is the order already complete? Look under Received." : "Everything has arrived. Orders appear here when they are sent to the supplier."}</td></tr>}
            </tbody>
          </table>
        )}
      </section>
      <p className="text-sm text-slate-500">Prices are not shown here.</p>
    </div>
  );
}
