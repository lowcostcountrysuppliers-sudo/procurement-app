import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate, formatMoney } from "@/lib/po";
import { myPendingTasks } from "@/lib/approvals";

export default async function DashboardPage() {
  const user = await requireUser();
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const po = { tenantId: user.tenantId, companyId: { in: companyIds } };
  const [pending, counts, suppliers, overdueAck, recent] = await Promise.all([
    myPendingTasks(user).then(async (tasks) => [
      ...(await db.purchaseOrder.findMany({
        where: { id: { in: tasks.filter((t) => t.docType === "PURCHASE_ORDER").map((t) => t.docId) }, status: "PENDING_APPROVAL" },
        include: { supplier: true, buyer: true }, orderBy: { submittedAt: "asc" }, take: 20,
      })).map((p) => ({ id: p.id, href: `/purchase-orders/${p.id}`, label: p.number, supplier: p.supplier.name, by: p.buyer.name, amount: formatMoney(p.netTotal, p.currencyCode), submitted: p.submittedAt })),
      ...(await db.contract.findMany({
        where: { id: { in: tasks.filter((t) => t.docType === "CONTRACT").map((t) => t.docId) }, status: "PENDING_APPROVAL" },
        include: { supplier: true, owner: true }, orderBy: { submittedAt: "asc" }, take: 20,
      })).map((c) => ({ id: c.id, href: `/contracts/${c.id}`, label: `Contract ${c.number}`, supplier: c.supplier.name, by: c.owner.name, amount: formatMoney(c.totalValue, c.currencyCode), submitted: c.submittedAt })),
    ]),
    db.purchaseOrder.groupBy({ by: ["status"], where: po, _count: true }),
    db.supplier.count({ where: { tenantId: user.tenantId, status: { not: "ARCHIVED" } } }),
    db.purchaseOrder.count({ where: { ...po, status: "SENT", ackDueDate: { lt: new Date() } } }),
    db.auditLog.findMany({ where: { tenantId: user.tenantId }, orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  const n = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Welcome, {user.name.split(" ")[0]}</h1>
        <p className="text-slate-600">{user.tenant.name}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Waiting for approval" value={n("PENDING_APPROVAL")} href="/purchase-orders?status=PENDING_APPROVAL" warn />
        <Stat label="Approved, not sent" value={n("APPROVED")} href="/purchase-orders?status=APPROVED" />
        <Stat label="Sent, awaiting acknowledgement" value={n("SENT")} href="/purchase-orders?status=SENT" note={overdueAck ? `${overdueAck} overdue` : undefined} />
        <Stat label="Suppliers" value={suppliers} href="/suppliers" />
      </div>

      {(pending.length > 0 || user.memberships.some((m) => m.role.permissions.includes("approval.decide"))) && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">Approvals waiting for you</h2>
          {pending.length ? (
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Document</th><th>Supplier</th><th>Requested by</th><th className="text-right">Value</th><th className="pl-4">Submitted</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {pending.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2"><Link href={p.href} className="font-medium text-blue-700 hover:underline">{p.label}</Link></td>
                    <td>{p.supplier}</td><td>{p.by}</td>
                    <td className="text-right">{p.amount}</td>
                    <td className="pl-4 text-slate-500">{formatDate(p.submitted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="mt-2 text-sm text-slate-500">Nothing to approve right now.</p>}
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Recent activity</h2>
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {recent.map((r) => (
            <li key={r.id} className="flex justify-between py-2">
              <span className="text-slate-700">{r.action}{(r.details as { number?: string } | null)?.number ? ` · ${(r.details as { number: string }).number}` : ""}</span>
              <span className="text-slate-500">{r.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value, href, warn, note }: { label: string; value: number; href: string; warn?: boolean; note?: string }) {
  return (
    <Link href={href} className="rounded-xl border border-slate-200 bg-white p-5 hover:border-blue-300">
      <p className="text-sm text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${warn && value ? "text-amber-600" : "text-slate-900"}`}>{value}</p>
      {note && <p className="text-xs text-red-600">{note}</p>}
    </Link>
  );
}
