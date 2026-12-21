import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeStep, myPendingTasks } from "@/lib/approvals";
import { formatDate, formatMoney } from "@/lib/po";

export default async function ApprovalsPage() {
  const user = await requireUser();
  const tasks = await myPendingTasks(user);
  const pos = await db.purchaseOrder.findMany({
    where: { id: { in: tasks.filter((t) => t.docType === "PURCHASE_ORDER").map((t) => t.docId) }, status: "PENDING_APPROVAL" },
    include: { supplier: true, buyer: true, company: true }, orderBy: { submittedAt: "asc" },
  });
  const allTasks = await db.approvalTask.findMany({
    where: { docType: "PURCHASE_ORDER", docId: { in: pos.map((p) => p.id) }, round: { in: [...new Set(tasks.map((t) => t.round))] } },
    orderBy: [{ stepNo: "asc" }, { createdAt: "asc" }],
  });
  const flowOf = (docId: string) => {
    const mine = tasks.find((t) => t.docId === docId)!;
    const flow = allTasks.filter((t) => t.docId === docId && t.round === mine.round);
    const lastStep = Math.max(...flow.map((t) => t.stepNo));
    return { mine, flow, lastStep, active: activeStep(flow) };
  };
  const recent = await db.approvalTask.findMany({ where: { tenantId: user.tenantId, decidedById: user.id }, orderBy: { decidedAt: "desc" }, take: 10 });
  const recentPos = await db.purchaseOrder.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } });

  return (
    <div className="max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold text-slate-900">Approvals</h1>
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{["Document", "Approval workflow", "Supplier", "Buyer", "Net", "Submitted"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pos.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3"><Link href={`/purchase-orders/${p.id}`} className="font-medium text-blue-700 hover:underline">PO {p.number}</Link></td>
                <td className="px-4 py-3">
                  {(() => {
                    const { mine, flow, lastStep, active } = flowOf(p.id);
                    return (
                      <>
                        <span className="flex flex-wrap items-center gap-1">
                          {flow.map((t, i) => (
                            <span key={t.id} className="flex items-center gap-1">
                              {i > 0 && <span className="text-slate-300">→</span>}
                              <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${t.status === "APPROVED" ? "bg-green-50 text-green-700" : active.includes(t) ? "bg-amber-50 font-medium text-amber-800" : "bg-slate-100 text-slate-500"}`}>
                                {t.status === "APPROVED" && "✓ "}{t.label}
                              </span>
                            </span>
                          ))}
                        </span>
                        <span className="mt-1 block text-xs font-medium text-slate-700">
                          Step {mine.stepNo} of {lastStep}{mine.stepNo === lastStep ? " · You are the last approver" : ""}
                        </span>
                      </>
                    );
                  })()}
                </td>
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
