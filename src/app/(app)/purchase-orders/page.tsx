import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { PO_STATUSES, PO_STATUS_LABEL, PO_STATUS_STYLE, canViewAllPOs, canViewPOs, myApprovalPoIds, formatDate, formatMoney, type PoStatusKey } from "@/lib/po";
import { receiptsOn, receivedStates } from "@/lib/receipts";
import type { Prisma } from "@/generated/prisma/client";

const PAGE_SIZE = 50;
const CARDS: PoStatusKey[] = ["DRAFT", "PENDING_APPROVAL", "REJECTED", "APPROVED", "SENT", "ACKNOWLEDGED"];

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewPOs(user)) return <p className="text-slate-600">You do not have access to purchase orders.</p>;
  const { q = "", status = "", page = "1" } = await searchParams;
  const pageNo = Math.max(1, Number(page) || 1);
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const base: Prisma.PurchaseOrderWhereInput = { tenantId: user.tenantId, companyId: { in: companyIds }, ...(canViewAllPOs(user) ? {} : { id: { in: await myApprovalPoIds(user) } }) };
  const where: Prisma.PurchaseOrderWhereInput = { ...base };
  if ((PO_STATUSES as readonly string[]).includes(status)) where.status = status as PoStatusKey;
  else if (status !== "all") where.status = { notIn: ["CLOSED", "CANCELLED"] };
  if (q) {
    const c = { contains: q, mode: "insensitive" as const };
    where.OR = [
      { number: c }, { projectNo: c }, { quoteNo: c }, { supplier: { name: c } }, { supplier: { number: c } },
      { lines: { some: { OR: [{ itemNo: c }, { description: c }, { supplierPartNo: c }, { projectNo: c }] } } },
    ];
  }
  const [counts, pos, total] = await Promise.all([
    db.purchaseOrder.groupBy({ by: ["status"], where: base, _count: true }),
    db.purchaseOrder.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (pageNo - 1) * PAGE_SIZE, take: PAGE_SIZE,
      include: { supplier: true, company: true, buyer: true, lines: { select: { dueDate: true } } },
    }),
    db.purchaseOrder.count({ where }),
  ]);
  const arrived = receiptsOn(user.tenant) ? await receivedStates(pos.filter((p) => ["SENT", "ACKNOWLEDGED"].includes(p.status)).map((p) => p.id)) : null;
  const count = new Map(counts.map((c) => [c.status, c._count]));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (extra: Record<string, string>) => `/purchase-orders?${new URLSearchParams({ q, status, ...extra })}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">Purchase orders</h1>
        {hasPermission(user, "po.manage") && (
          <Link href="/purchase-orders/new" className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Create PO</Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {CARDS.map((s) => (
          <Link key={s} href={`/purchase-orders?status=${s}`}
            className={`flex items-center gap-3 rounded-xl border bg-white px-4 py-3 hover:border-blue-300 ${status === s ? "border-blue-500" : "border-slate-200"}`}>
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${count.get(s) ? "border-amber-300 text-amber-700" : "border-slate-200 text-slate-400"}`}>{count.get(s) ?? 0}</span>
            <span className="text-sm text-slate-700">{PO_STATUS_LABEL[s]}</span>
          </Link>
        ))}
      </div>

      <form className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <input name="q" defaultValue={q} placeholder="Search PO no., supplier, item no., project…" className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <select name="status" defaultValue={status} className="rounded-md border border-slate-300 px-3 py-2 text-sm">
          <option value="">Open POs</option>
          <option value="all">All POs</option>
          {PO_STATUSES.map((s) => <option key={s} value={s}>{PO_STATUS_LABEL[s]}</option>)}
        </select>
        <button className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white">Search</button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{["PO / version", "Status", "Company / buyer", "Supplier", "Net total", "Next delivery", ""].map((x) => <th key={x} className="px-4 py-3 font-medium">{x}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pos.map((po) => {
              const firstDue = po.lines.map((l) => l.dueDate).filter((d): d is Date => !!d).sort((a, b) => +a - +b)[0];
              return (
                <tr key={po.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3">
                    <Link href={`/purchase-orders/${po.id}`} className="font-medium text-blue-700 hover:underline">{po.number}</Link>
                    <span className="block text-xs text-slate-500">v{po.version} · {formatDate(po.orderDate)}</span>
                  </td>
                  <td className="px-4 py-3"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${PO_STATUS_STYLE[po.status]}`}>{PO_STATUS_LABEL[po.status]}</span>{arrived?.get(po.id) && <span className={`mt-1 block w-fit whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${arrived.get(po.id) === "Received" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{arrived.get(po.id)}</span>}</td>
                  <td className="px-4 py-3 text-slate-700">{po.company.name}<span className="block text-xs text-slate-500">{po.buyer.name}</span></td>
                  <td className="px-4 py-3 text-slate-700">{po.supplier.name}<span className="block text-xs text-slate-500">{po.supplier.number}</span></td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-900">{formatMoney(po.netTotal, po.currencyCode)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700">{firstDue ? <>{formatDate(firstDue)}<DaysLeft date={firstDue} done={["CLOSED", "CANCELLED"].includes(po.status) || !!po.noMoreAt || arrived?.get(po.id) === "Received"} /></> : <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3"><Link href={`/purchase-orders/${po.id}`} className="text-blue-700 hover:underline">Open</Link></td>
                </tr>
              );
            })}
            {!pos.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">{q || status ? "No purchase orders match." : "No purchase orders yet."}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm">
          {pageNo > 1 && <Link href={link({ page: String(pageNo - 1) })} className="text-blue-700 hover:underline">Previous</Link>}
          <span className="text-slate-600">Page {pageNo} of {pages} · {total} POs</span>
          {pageNo < pages && <Link href={link({ page: String(pageNo + 1) })} className="text-blue-700 hover:underline">Next</Link>}
        </div>
      )}
    </div>
  );
}

const DAY = 24 * 60 * 60 * 1000;
function DaysLeft({ date, done }: { date: Date; done: boolean }) {
  if (done) return null;
  const today = new Date(new Date().toISOString().slice(0, 10));
  const days = Math.round((+date - +today) / DAY);
  const [text, cls] =
    days < 0 ? [`${-days} day${days === -1 ? "" : "s"} late`, "bg-red-50 text-red-700"]
    : days === 0 ? ["Due today", "bg-amber-50 text-amber-700"]
    : [`${days} day${days === 1 ? "" : "s"} left`, days <= 7 ? "bg-amber-50 text-amber-700" : "bg-green-50 text-green-700"];
  return <span className={`mt-0.5 block w-fit rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{text}</span>;
}
