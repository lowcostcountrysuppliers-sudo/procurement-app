import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { myPendingTasks } from "@/lib/approvals";
import { formatDate, formatMoney } from "@/lib/po";

export default async function ApprovalsPage() {
  const user = await requireUser();
  const tasks = await myPendingTasks(user);
  const pos = await db.purchaseOrder.findMany({
    where: { id: { in: tasks.filter((t) => t.docType === "PURCHASE_ORDER").map((t) => t.docId) }, status: "PENDING_APPROVAL" },
    include: { supplier: true, buyer: true, company: true }, orderBy: { submittedAt: "asc" },
  });
  const recent = await db.approvalTask.findMany({ where: { tenantId: user.tenantId, decidedById: user.id }, orderBy: { decidedAt: "desc" }, take: 10 });
  const recentPos = await db.purchaseOrder.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } });

  return (
    <div className="max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold text-slate-900">Approvals</h1>
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{["Document", "Waiting for", "Supplier", "Buyer", "Net", "Submitted"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pos.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3"><Link href={`/purchase-orders/${p.id}`} className="font-medium text-blue-700 hover:underline">PO {p.number}</Link></td>
                <td className="px-4 py-3 text-slate-700">{tasks.find((t) => t.docId === p.id)?.label}</td>
                <td className="px-4 py-3">{p.supplier.name}</td>
                <td className="px-4 py-3">{p.buyer.name}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right">{formatMoney(p.netTotal, p.currencyCode)}</td>
                <td className="px-4 py-3 text-slate-500">{formatDate(p.submittedAt)}</td>
              </tr>
            ))}
            {!pos.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">Nothing is waiting for your approval.</td></tr>}
          </tbody>
        </table>
      </section>
      {recent.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-slate-900">Your recent decisions</h2>
          <ul className="mt-2 divide-y divide-slate-100">
            {recent.map((r) => (
              <li key={r.id} className="flex justify-between py-1.5">
                <Link href={`/purchase-orders/${r.docId}`} className="text-blue-700 hover:underline">PO {recentPos.find((p) => p.id === r.docId)?.number}</Link>
                <span className={r.status === "APPROVED" ? "text-green-700" : "text-red-700"}>{r.status.toLowerCase()} {formatDate(r.decidedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
