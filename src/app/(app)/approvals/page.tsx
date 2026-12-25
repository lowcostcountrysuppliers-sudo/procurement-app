import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeStep, myPendingTasks } from "@/lib/approvals";
import { docTypesOn } from "@/lib/modules";
import { formatDate, formatMoney } from "@/lib/po";
import { pendingExpenseDocs } from "@/lib/expenses";
import { pendingInvoiceDocs } from "@/lib/invoices";
import { pendingRequestDocs } from "@/lib/requests";

export default async function ApprovalsPage() {
  const user = await requireUser();
  const tasks = await myPendingTasks(user);
  const pos = await db.purchaseOrder.findMany({
    where: { id: { in: tasks.filter((t) => t.docType === "PURCHASE_ORDER").map((t) => t.docId) }, status: "PENDING_APPROVAL" },
    include: { supplier: true, buyer: true, company: true }, orderBy: { submittedAt: "asc" },
  });
  const contracts = await db.contract.findMany({
    where: { id: { in: tasks.filter((t) => t.docType === "CONTRACT").map((t) => t.docId) }, status: "PENDING_APPROVAL" },
    include: { supplier: true, owner: true }, orderBy: { submittedAt: "asc" },
  });
  const docs = [
    ...pos.map((p) => ({ id: p.id, href: `/purchase-orders/${p.id}`, label: p.number, kind: "PO", supplier: p.supplier.name, by: p.buyer.name, amount: formatMoney(p.netTotal, p.currencyCode), submitted: p.submittedAt })),
    ...contracts.map((c) => ({ id: c.id, href: `/contracts/${c.id}`, label: `${c.number} ${c.name}`, kind: "Contract", supplier: c.supplier.name, by: c.owner.name, amount: formatMoney(c.totalValue, c.currencyCode), submitted: c.submittedAt })),
    ...(await pendingExpenseDocs(user, tasks)),
    ...(await pendingRequestDocs(user, tasks)),
    ...(await pendingInvoiceDocs(user, tasks)),
  ];
  const allTasks = await db.approvalTask.findMany({
    where: { docId: { in: docs.map((p) => p.id) }, round: { in: [...new Set(tasks.map((t) => t.round))] } },
    orderBy: [{ stepNo: "asc" }, { createdAt: "asc" }],
  });
  const flowOf = (docId: string) => {
    const mine = tasks.find((t) => t.docId === docId)!;
    const flow = allTasks.filter((t) => t.docId === docId && t.round === mine.round);
    const lastStep = Math.max(...flow.map((t) => t.stepNo));
    return { mine, flow, lastStep, active: activeStep(flow) };
  };
  const recent = await db.approvalTask.findMany({ where: { tenantId: user.tenantId, decidedById: user.id, docType: { in: docTypesOn(user.tenant) } }, orderBy: { decidedAt: "desc" }, take: 10 });
  const recentPos = [
    ...(await db.purchaseOrder.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } })).map((p) => ({ ...p, href: `/purchase-orders/${p.id}` })),
    ...(await db.contract.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } })).map((c) => ({ ...c, href: `/contracts/${c.id}` })),
    ...(await db.expenseClaim.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } })).map((c) => ({ ...c, href: `/expenses/claims/${c.id}` })),
    ...(await db.expenseTrip.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } })).map((t) => ({ ...t, href: `/expenses/trips/${t.id}` })),
    ...(await db.purchaseRequest.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } })).map((r) => ({ ...r, href: `/catalog/requests/${r.id}` })),
    ...(await db.invoice.findMany({ where: { id: { in: recent.map((r) => r.docId) } }, select: { id: true, number: true } })).map((i) => ({ ...i, href: `/invoices/${i.id}` })),
  ];

  return (
    <div className="max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold text-slate-900">Approvals</h1>
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{["Document", "Approval workflow", "Supplier or title", "Requested by", "Value", "Submitted"].map((h) => <th key={h} className={`px-4 py-3 font-medium ${h === "Value" ? "text-right" : ""}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {docs.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3"><span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{p.kind}</span><Link href={p.href} className="font-medium text-blue-700 hover:underline">{p.label}</Link></td>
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
                <td className="px-4 py-3">{p.supplier}</td>
                <td className="px-4 py-3">{p.by}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right">{p.amount}</td>
                <td className="px-4 py-3 text-slate-500">{formatDate(p.submitted)}</td>
              </tr>
            ))}
            {!docs.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">Nothing is waiting for your approval.</td></tr>}
          </tbody>
        </table>
      </section>
      {recent.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-slate-900">Your recent decisions</h2>
          <ul className="mt-2 divide-y divide-slate-100">
            {recent.map((r) => (
              <li key={r.id} className="flex justify-between py-1.5">
                <Link href={recentPos.find((p) => p.id === r.docId)?.href ?? "#"} className="text-blue-700 hover:underline">{recentPos.find((p) => p.id === r.docId)?.number}</Link>
                <span className={r.status === "APPROVED" ? "text-green-700" : "text-red-700"}>{r.status.toLowerCase()} {formatDate(r.decidedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
