import Link from "next/link";
import { canOpenSuppliers, hasPermission, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canViewAllPOs, formatDate, formatMoney } from "@/lib/po";
import { latestRoundsFor, myPendingTasks } from "@/lib/approvals";
import { canManageContracts, canViewContracts } from "@/lib/contracts";
import { atRisk, renewalItems, weekStart } from "@/lib/renewals";
import { contractValueSummary, valueByCategory } from "@/lib/contract-stats";
import { expenseAccess, expensesOn, pendingExpenseDocs } from "@/lib/expenses";
import { canShop } from "@/lib/catalog";
import { canReceive, ON_ITS_WAY, receivable } from "@/lib/receipts";
import { canSeeInvoices, forMeWhere, invoiceAccess, invoiceWhere, pendingInvoiceDocs } from "@/lib/invoices";
import { pendingRequestDocs } from "@/lib/requests";
import { canUseTickets, ticketAccess, ticketSettings, todayAt } from "@/lib/tickets";
import { ApprovalMini } from "@/components/approval-stepper";
import { EvaluationTasks } from "./evaluation-tasks";
import { AT_RISK_NOTE, AtRiskList, CategoryDonut, RenewalCalendar } from "@/components/renewal-calendar";

const ACTION_LABEL: Record<string, string> = {
  "po.created": "Purchase order created", "po.submitted": "Purchase order sent for approval", "po.approved": "Purchase order approved", "po.rejected": "Purchase order rejected",
  "po.sent": "Purchase order sent to supplier", "po.acknowledged": "Supplier confirmed an order", "contract.created": "Contract created", "contract.submitted": "Contract sent for approval",
  "contract.approved": "Contract approved", "contract.agreed": "Contract agreed", "contract.supplier_agreed": "Supplier agreed a contract", "contract.signed": "Contract signed",
  "contract.version_received": "New contract version from supplier", "contract.renewal_decided": "Renewal decided", "supplier.created": "Supplier added", "supplier.audit_dates_changed": "Supplier audit dates changed", "supplier.audits_planned": "Supplier audits planned",
  "evaluation.started": "Supplier evaluations started", "evaluation.scored": "Supplier scores submitted", "evaluation.finished": "Supplier evaluation finished", "evaluation.sent_to_supplier": "Evaluation result sent to supplier",
  "questionnaire.sent": "Questionnaire sent to supplier", "questionnaire.answered": "Supplier answered a questionnaire", "improvement.created": "Improvement action added", "improvement.done": "Improvement action done", "user.login": "Signed in", "microsoft.connected": "Microsoft 365 connected", "microsoft.disconnected": "Microsoft 365 disconnected", "microsoft.settings": "Microsoft sign-in changed", "microsoft.linked": "Microsoft account linked", "teams.channel_added": "Teams channel added", "teams.channel_changed": "Teams channel changed", "teams.channel_removed": "Teams channel removed", "contract.signer_signed": "A signer signed a contract", "contract.sent_for_signature": "Contract sent for signature",
  "contract.shared": "Contract sent for review", "contract.terms_updated": "Contract variables updated", "contract.version_added": "New contract version", "contract.items_imported": "Contract items imported",
  "saving.created": "Savings project added", "saving.updated": "Savings project changed", "saving.step": "Savings project moved", "saving.deleted": "Savings project deleted", "saving.targets_changed": "Savings targets changed",
  "expense.submitted": "Expenses sent for approval", "expense.auto_approved": "Expenses approved automatically", "expense.approved": "Expenses approved", "expense.rejected": "Expenses rejected", "expense.sent_back": "Expenses sent back",
  "expense.taken_back": "Expenses taken back", "expense.paid": "Expenses paid", "expense.payment_undone": "Expense payment undone", "expense.exported": "Expenses exported for the accounts", "expense.settings_changed": "Expense settings changed",
  "trip.submitted": "Trip sent for approval", "trip.approved": "Trip approved", "trip.rejected": "Trip rejected", "trip.sent_back": "Trip sent back", "trip.cancelled": "Trip cancelled", "trip.advance_paid": "Money in advance paid", "trip.advance_returned": "Advance given back",
  "po.approved_by_request": "Purchase order approved with the request", "request.submitted": "Catalog request sent for approval", "request.auto_approved": "Small catalog request sent to the buyer", "request.approved": "Catalog request approved", "request.rejected": "Catalog request rejected",
  "receipt.saved": "Goods received", "receipt.taken_back": "Goods receipt taken back", "po.goods_received": "Goods arrived for an order", "po.price_lowered": "Order price lowered to the invoice", "po.closed": "Purchase order closed", "po.reopened": "Purchase order open again",
  "po.nothing_more_will_come": "Nothing more expected for an order", "po.more_will_come": "Order waits for the rest again",
  "invoice.uploaded": "Invoice uploaded", "invoice.typed": "Invoice typed in", "invoice.checked": "Invoice compared with the order", "invoice.decided": "Decision on an invoice", "invoice.approved": "Invoice approved", "invoice.rejected": "Invoice rejected", "invoice.credit_requested": "Credit note requested",
  "invoice.paid": "Invoice paid", "invoice.payment_undone": "Invoice payment undone", "invoice.cancelled": "Invoice cancelled", "invoice.deleted": "Invoice deleted", "invoice.settings_changed": "Invoice settings changed",
  "request.sent_back": "Catalog request sent back", "request.taken_back": "Catalog request taken back", "request.deleted": "Catalog request deleted", "request.asked": "Question sent to the buyer", "request.answered": "Question answered",
  "ticket.opened": "Ticket opened", "ticket.started": "Work on a ticket started", "ticket.given": "Ticket given to a colleague", "ticket.moved": "Ticket moved to another department", "ticket.closed": "Ticket closed", "ticket.reopened": "Ticket opened again", "ticket.settings_changed": "Ticket settings changed",
};

export default async function DashboardPage() {
  const user = await requireUser();
  // Shown to the person who signed the company up, until they add a first colleague.
  const newAdmin = hasPermission(user, "admin.settings") && (await db.user.count({ where: { tenantId: user.tenantId } })) === 1;
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const po = { tenantId: user.tenantId, companyId: { in: companyIds } };
  const showPOs = canViewAllPOs(user), showContracts = canViewContracts(user);
  const tasks = await myPendingTasks(user);
  const [poDocs, contractDocs, counts, suppliers, overdueAck, recent, activeContracts] = await Promise.all([
    db.purchaseOrder.findMany({ where: { id: { in: tasks.filter((t) => t.docType === "PURCHASE_ORDER").map((t) => t.docId) }, status: "PENDING_APPROVAL" }, include: { supplier: true, buyer: true }, orderBy: { submittedAt: "asc" }, take: 20 }),
    db.contract.findMany({ where: { id: { in: tasks.filter((t) => t.docType === "CONTRACT").map((t) => t.docId) }, status: "PENDING_APPROVAL" }, include: { supplier: true, owner: true }, orderBy: { submittedAt: "asc" }, take: 20 }),
    db.purchaseOrder.groupBy({ by: ["status"], where: po, _count: true }),
    db.supplier.count({ where: { tenantId: user.tenantId, status: { not: "ARCHIVED" } } }),
    db.purchaseOrder.count({ where: { ...po, status: "SENT", ackDueDate: { lt: new Date() } } }),
    // People who may not see all orders get only their own activity here, not order and contract numbers of others.
    db.auditLog.findMany({ where: { tenantId: user.tenantId, ...(canOpenSuppliers(user) || hasPermission(user, "request.read.all") ? {} : { userId: user.id }), action: { not: "user.login" }, NOT: { action: { startsWith: "platform." } } }, orderBy: { createdAt: "desc" }, take: 8 }),
    showContracts ? db.contract.count({ where: { tenantId: user.tenantId, companyId: { in: companyIds }, status: "ACTIVE" } }) : 0,
  ]);
  const pending = [
    ...poDocs.map((p) => ({ id: p.id, docType: "PURCHASE_ORDER" as const, href: `/purchase-orders/${p.id}`, label: p.number, kind: "PO", supplier: p.supplier.name, by: p.buyer.name, amount: formatMoney(p.netTotal, p.currencyCode), submitted: p.submittedAt })),
    ...contractDocs.map((c) => ({ id: c.id, docType: "CONTRACT" as const, href: `/contracts/${c.id}`, label: c.number, kind: "Contract", supplier: c.supplier.name, by: c.owner.name, amount: formatMoney(c.totalValue || c.annualValue, c.currencyCode), submitted: c.submittedAt })),
    ...(await pendingExpenseDocs(user, tasks)),
    ...(await pendingRequestDocs(user, tasks)),
    ...(await pendingInvoiceDocs(user, tasks)),
  ];
  const withExpenses = expensesOn(user), access = withExpenses ? await expenseAccess(user) : null;
  const toPay = access?.finance ? await db.expenseClaim.count({ where: { companyId: access.companyId, status: "APPROVED" } }) + await db.expenseTrip.count({ where: { companyId: access.companyId, status: "APPROVED", advanceAsked: { gt: 0 }, advancePaidOn: null } }) : null;
  // Tiles for goods receipt and invoices.
  const invoices = (await canSeeInvoices(user)) ? await invoiceAccess(user) : null, waiting = await canReceive(user);
  const [invoicesForMe, invoicesToPay, toReceive] = await Promise.all([
    invoices ? db.invoice.count({ where: { AND: [await invoiceWhere(user, invoices), await forMeWhere(user, invoices)] } }) : 0,
    invoices?.finance ? db.invoice.count({ where: { companyId: invoices.companyId, status: "READY" } }) : 0,
    waiting ? db.purchaseOrder.count({ where: { AND: [receivable(user), ON_ITS_WAY, { noMoreAt: null, lines: { some: { deliveredOn: null } } }] } }) : 0,
  ]);
  // Tickets: a tile for everybody who has some or works on them.
  const withTickets = await canUseTickets(user), desk = withTickets ? await ticketAccess(user) : null, mine = { assigneeId: user.id, status: { not: "CLOSED" as const } };
  const [myTickets, lateTickets] = desk ? await Promise.all([db.ticket.count({ where: mine }), db.ticket.count({ where: { ...mine, neededBy: { lt: todayAt(await ticketSettings(desk.companyId)) } } })]) : [0, 0];
  const flows = await latestRoundsFor(pending.map((p) => ({ docType: p.docType, docId: p.id })));
  const renewals = showContracts ? await renewalItems(user, 400) : null;
  const risk = renewals ? atRisk(renewals.items) : [];
  const valueAtRisk = risk.reduce((s, i) => s + (i.valueCompany ?? 0), 0);
  const cats = renewals ? await valueByCategory(user, renewals.currency) : [];
  const cv = renewals ? await contractValueSummary(user, renewals.currency) : null;
  const n = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const hour = Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Istanbul" }));
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const monday = weekStart(0);
  const due90 = renewals?.items.filter((i) => i.daysToKey <= 90 && !i.decision).length ?? 0;
  const pipeline = [["Draft", n("DRAFT"), "bg-slate-300"], ["In approval", n("PENDING_APPROVAL"), "bg-amber-400"], ["Approved", n("APPROVED"), "bg-blue-400"], ["Sent", n("SENT"), "bg-indigo-500"], ["Confirmed", n("ACKNOWLEDGED"), "bg-green-500"]] as const;
  const pipeTotal = pipeline.reduce((s, p) => s + p[1], 0);

  return (
    <div className="max-w-6xl space-y-6">
      {newAdmin && <AdminWelcome company={user.tenant.name} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-slate-500">{user.tenant.name}</p>
          <h1 className="text-3xl font-light text-slate-900">{greet}, {user.name.split(" ")[0]}</h1>
        </div>
        <div className="flex gap-2">
          {hasPermission(user, "po.manage") && <Link href="/purchase-orders/new" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">+ Purchase order</Link>}
          {showContracts && canManageContracts(user) && <Link href="/contracts/new" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">+ Contract</Link>}
          {canShop(user) && !hasPermission(user, "po.manage") && <Link href="/catalog/shop" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">Shop in the catalog</Link>}
          {withExpenses && <Link href="/expenses" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">+ Expense</Link>}
          {desk?.create && <Link href="/tickets/new" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">+ Ticket</Link>}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile icon="✓" tone="amber" label="Waiting for your approval" value={String(pending.length)} href="/approvals" />
        {showPOs && <Tile icon="✉" tone="indigo" label="Orders awaiting supplier confirmation" value={String(n("SENT"))} href="/purchase-orders?status=SENT" note={overdueAck ? `${overdueAck} overdue` : undefined} />}
        {showContracts && <Tile icon="▤" tone="green" label="Active contracts" value={String(activeContracts)} href="/contracts?status=ACTIVE" />}
        {showContracts ? <Tile icon="🔔" tone="orange" label="Renewal decisions due in 90 days" value={String(due90)} href="/contracts/renewals" note={risk.length ? `${risk.length} at risk` : undefined} /> : canOpenSuppliers(user) && <Tile icon="◎" tone="indigo" label="Suppliers" value={String(suppliers)} href="/suppliers" />}
        {waiting && <Tile icon="▣" tone="indigo" label="Orders to receive" value={String(toReceive)} href="/goods-receipt" />}
        {invoices && <Tile icon="▤" tone="amber" label="Invoices waiting for you" value={String(invoicesForMe)} href="/invoices?show=me" />}
        {invoices?.finance && <Tile icon="€" tone="green" label="Invoices to pay" value={String(invoicesToPay)} href="/invoices/pay" />}
        {desk && (desk.team.length > 0 || myTickets > 0) && <Tile icon="✎" tone="indigo" label="Tickets waiting for you" value={String(myTickets)} href="/tickets" note={lateTickets ? `${lateTickets} late` : undefined} />}
        {toPay !== null && <Tile icon="€" tone="green" label="Expenses to pay" value={String(toPay)} href="/expenses/pay" />}
      </div>

      {cv && renewals && (
        <Link href="/contracts?status=ACTIVE" className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-md sm:grid-cols-4">
          <div><p className="text-xs text-indigo-600">Signed contracts value {cv.year}</p><p className="text-xl font-semibold text-slate-900">{formatMoney(cv.thisYear, renewals.currency)}</p><p className="text-[11px] text-slate-400">{cv.active} active contracts</p></div>
          <div><p className="text-xs text-indigo-600">Signed contracts value {cv.year + 1}</p><p className="text-xl font-semibold text-slate-900">{formatMoney(cv.nextYear, renewals.currency)}</p><p className="text-[11px] text-slate-400">already committed for next year</p></div>
          <div><p className="text-xs text-indigo-600">Total value of signed contracts</p><p className="text-xl font-semibold text-slate-900">{formatMoney(cv.activeTotal, renewals.currency)}</p><p className="text-[11px] text-slate-400">whole contract term</p></div>
          <div><p className="text-xs text-indigo-600">Approved, waiting for signature</p><p className="text-xl font-semibold text-slate-900">{formatMoney(cv.toSignValue, renewals.currency)}</p><p className="text-[11px] text-slate-400">{cv.toSign} contracts{cv.missingRate ? " · some currencies left out (no exchange rate)" : ""}</p></div>
        </Link>
      )}

      {(pending.length > 0 || user.memberships.some((m) => m.role.permissions.includes("approval.decide"))) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-slate-900">Approvals waiting for you</h2><Link href="/approvals" className="text-xs font-medium text-orange-600 hover:underline">See all</Link></div>
          {pending.length ? (
            <ul className="divide-y divide-slate-100">
              {pending.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                  <span className="w-16 rounded-md bg-slate-100 px-1.5 py-0.5 text-center text-xs text-slate-600">{p.kind}</span>
                  <Link href={p.href} className="w-28 font-medium text-blue-700 hover:underline">{p.label}</Link>
                  <span className="min-w-32 flex-1 truncate text-slate-700">{p.supplier} <span className="text-slate-400">· {p.by}</span></span>
                  <ApprovalMini tasks={flows.get(p.id) ?? []} />
                  <span className="w-32 text-right font-medium text-slate-900">{p.amount}</span>
                  <span className="w-24 text-right text-xs text-slate-500">{formatDate(p.submitted)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="rounded-xl bg-green-50 px-3 py-3 text-sm text-green-700">✓ Nothing to approve right now.</p>}
        </section>
      )}

      <EvaluationTasks user={user} />

      {renewals && <RenewalCalendar items={renewals.items} monday={monday} allHref="/contracts/renewals" nextRenewal={renewals.items.find((i) => i.keyDate >= monday)} />}

      <div className={`grid gap-5 ${renewals ? "lg:grid-cols-[1fr_14rem_1fr]" : "lg:grid-cols-2"}`}>
        {renewals && <AtRiskList items={risk} />}
        {renewals && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm"><p className="text-xs text-indigo-600">Total contract value at risk</p><p className="text-xl font-semibold text-slate-900">{formatMoney(valueAtRisk, renewals.currency)}</p><p className="mt-1 text-[10px] leading-tight text-slate-400">{AT_RISK_NOTE}</p></div>
            <CategoryDonut data={cats} title="Top 3 contract categories" />
          </div>
        )}
        <div className="space-y-5">
          {showPOs && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mb-3 font-semibold text-slate-900">Purchase orders</h2>
              <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">{pipeTotal > 0 && pipeline.map(([l, v, c]) => v ? <span key={l} className={c} style={{ width: `${(v / pipeTotal) * 100}%` }} title={`${l}: ${v}`} /> : null)}</div>
              <ul className="mt-3 grid grid-cols-2 gap-1 text-xs text-slate-600">{pipeline.map(([l, v, c]) => <li key={l} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-full ${c}`} />{l} <b className="text-slate-900">{v}</b></li>)}</ul>
            </section>
          )}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-slate-900">Recent activity</h2>
            {!recent.length && <p className="mt-2 text-sm text-slate-500">Nothing yet.</p>}
            <ul className="mt-2 space-y-2 text-sm">
              {recent.map((r) => (
                <li key={r.id} className="flex items-start gap-2">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" />
                  <span className="flex-1 text-slate-700">{ACTION_LABEL[r.action] ?? r.action.replace(/[._]/g, " ")}{(r.details as { number?: string } | null)?.number ? ` · ${(r.details as { number: string }).number}` : ""}</span>
                  <span className="shrink-0 text-xs text-slate-400">{formatDate(r.createdAt)}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function AdminWelcome({ company }: { company: string }) {
  const steps = [
    { href: "/settings/company", title: "1. Company details", text: "Address, tax number and logo for your documents" },
    { href: "/settings/users", title: "2. Add your colleagues", text: "Give each one a role: Buyer, Manager, Director, Legal…" },
    { href: "/settings/approvals", title: "3. Approval rules", text: "Decide who approves what, and from which amount" },
  ];
  return (
    <section className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
      <h2 className="font-semibold text-slate-900">You are the company admin of {company}</h2>
      <p className="mt-1 text-sm text-slate-700">You signed the company up, so you can see everything, including Settings. Colleagues you add see only what their role allows, and only company admins see Settings.</p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-3">
        {steps.map((s) => (
          <li key={s.href}><Link href={s.href} className="block h-full rounded-xl border border-blue-100 bg-white p-4 hover:border-blue-300"><span className="block text-sm font-medium text-blue-700">{s.title}</span><span className="mt-1 block text-xs text-slate-600">{s.text}</span></Link></li>
        ))}
      </ul>
    </section>
  );
}

const TONE: Record<string, string> = { amber: "bg-amber-50 text-amber-600", indigo: "bg-indigo-50 text-indigo-600", green: "bg-green-50 text-green-600", orange: "bg-orange-50 text-orange-600" };
function Tile({ icon, tone, label, value, href, note }: { icon: string; tone: string; label: string; value: string; href: string; note?: string }) {
  return (
    <Link href={href} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg ${TONE[tone]}`}>{icon}</span>
      <span>
        <span className="block text-2xl font-semibold text-slate-900">{value}</span>
        <span className="block text-xs text-slate-500">{label}</span>
        {note && <span className="block text-xs font-medium text-red-600">{note}</span>}
      </span>
    </Link>
  );
}
