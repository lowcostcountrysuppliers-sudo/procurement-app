import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { PO_STATUS_LABEL, PO_STATUS_STYLE, canViewPOs, formatDate, formatMoney } from "@/lib/po";
import { PoDocument, loadPoDocument } from "@/components/po-document";
import { poAction } from "../actions";
import { CopyButton } from "./copy-button";
import { activeStep, canDecide, latestRound } from "@/lib/approvals";

const btn = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
const primary = "rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800";

function Op({ id, op, label, cls = btn, confirm }: { id: string; op: string; label: string; cls?: string; confirm?: string }) {
  return (
    <form action={poAction} className="inline">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} />
      <button className={cls} title={confirm}>{label}</button>
    </form>
  );
}

export default async function PoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser();
  if (!canViewPOs(user)) return <p className="text-slate-600">You do not have access to purchase orders.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const doc = await loadPoDocument({ id, tenantId: user.tenantId });
  if (!doc || !user.memberships.some((m) => m.companyId === doc.po.companyId)) notFound();
  const { po } = doc;
  const manage = hasPermission(user, "po.manage", po.companyId);
  const tasks = await latestRound("PURCHASE_ORDER", id);
  const active = po.status === "PENDING_APPROVAL" ? activeStep(tasks) : [];
  const decide = active.some((t) => canDecide(user, t));
  const deciders = await db.user.findMany({ where: { id: { in: tasks.map((t) => t.decidedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const [attachments, history, approver] = await Promise.all([
    db.poAttachment.findMany({ where: { poId: id }, select: { id: true, fileName: true, size: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    db.auditLog.findMany({ where: { tenantId: user.tenantId, entityType: "PurchaseOrder", entityId: id }, orderBy: { createdAt: "desc" }, take: 30 }),
    po.approvedById ? db.user.findUnique({ where: { id: po.approvedById }, select: { name: true } }) : null,
  ]);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const ackUrl = po.ackToken ? `${origin}/ack/${po.ackToken}` : null;
  const mail = ackUrl && po.supplier.email
    ? `mailto:${po.supplier.email}?subject=${encodeURIComponent(`Purchase order ${po.number} (version ${po.version})`)}&body=${encodeURIComponent(
      `Dear ${po.supplier.contacts[0]?.name ?? "Sir or Madam"},\n\nPlease find our purchase order ${po.number} attached.\n\nYou can view and acknowledge it here:\n${ackUrl}\n\nKind regards,\n${user.name}\n${po.company.name}`)}`
    : null;

  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/purchase-orders" className="text-sm text-blue-700 hover:underline">← Purchase orders</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{po.number}</h1>
        <span className="text-sm text-slate-500">Version {po.version}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PO_STATUS_STYLE[po.status]}`}>{PO_STATUS_LABEL[po.status]}</span>
        <span className="ml-auto text-lg font-semibold text-slate-900">{formatMoney(po.netTotal, po.currencyCode)} <span className="text-sm font-normal text-slate-500">net</span></span>
      </div>
      {sp.msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{sp.msg}</p>}
      {sp.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {po.status === "REJECTED" && po.rejectedReason && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">Rejected: {po.rejectedReason}</p>}

      <div className="flex flex-wrap gap-2">
        {manage && (po.status === "DRAFT" || po.status === "REJECTED") && <Link href={`/purchase-orders/${id}/edit`} className={btn}>Edit</Link>}
        {manage && po.status === "DRAFT" && <Op id={id} op="submit" label="Submit" cls={primary} />}
        {decide && po.status === "PENDING_APPROVAL" && <Op id={id} op="approve" label="Approve" cls="rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800" />}
        {manage && po.status === "APPROVED" && <Op id={id} op="send" label="Send to supplier by email" cls={primary} />}
        {manage && po.status === "APPROVED" && <Op id={id} op="mark_sent" label="Mark as sent (I sent it myself)" confirm="Use this if you send the PO from your own mailbox. No email is sent; delivery reminders still work." />}
        {manage && po.status === "SENT" && <Op id={id} op="record_ack" label="Record supplier acknowledgement" />}
        {manage && ["SENT", "ACKNOWLEDGED", "APPROVED"].includes(po.status) && <Op id={id} op="revise" label={po.status === "APPROVED" ? "Back to draft" : "Create revision"} />}
        {manage && po.status === "PENDING_APPROVAL" && <Op id={id} op="revise" label="Withdraw to draft" />}
        {manage && ["SENT", "ACKNOWLEDGED"].includes(po.status) && <Op id={id} op="close" label="Close" />}
        <a href={`/print/po/${id}`} target="_blank" className={btn}>Print / PDF</a>
        {manage && !["CLOSED", "CANCELLED"].includes(po.status) && <Op id={id} op="cancel" label="Cancel PO" cls="rounded-md px-3 py-2 text-sm text-red-600 hover:bg-red-50" />}
      </div>

      {decide && po.status === "PENDING_APPROVAL" && (
        <form action={poAction} className="flex flex-wrap gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <input type="hidden" name="id" value={id} />
          <input name="reason" placeholder="Comment (required to reject)" className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
          <button name="op" value="reject" className="rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700">Reject</button>
          <button name="op" value="approve" className="rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800">Approve with comment</button>
        </form>
      )}

      {ackUrl && po.status === "SENT" && (
        <section className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
          <p className="font-medium text-slate-900">Send this to the supplier</p>
          <ol className="list-decimal space-y-1 pl-5 text-slate-700">
            <li>Click <b>Print / PDF</b> and save the PO as a PDF.</li>
            <li>Email it with the acknowledgement link below. The supplier can open the PO and acknowledge it without an account.</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-white px-2 py-1 text-xs">{ackUrl}</code>
            <CopyButton text={ackUrl} />
            {mail && <a href={mail} className="text-blue-700 underline">Open email to {po.supplier.email}</a>}
          </div>
        </section>
      )}

      {tasks.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-slate-900">Approval steps</h2>
          {decide && <p className="text-xs font-medium text-amber-700">{active[0]?.stepNo === Math.max(...tasks.map((t) => t.stepNo)) ? "You are the last approver: your approval completes it." : `Your approval moves it to step ${(active[0]?.stepNo ?? 0) + 1}.`}</p>}
          <ol className="mt-2 space-y-1.5">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                <span className="w-14 text-slate-500">Step {t.stepNo}</span>
                <span className="text-slate-800">{t.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  t.status === "APPROVED" ? "bg-green-50 text-green-700" : t.status === "REJECTED" ? "bg-red-50 text-red-700"
                  : t.status === "SKIPPED" ? "bg-slate-100 text-slate-400" : active.includes(t) ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
                  {t.status === "PENDING" ? (active.includes(t) ? "Waiting now" : "Later") : t.status[0] + t.status.slice(1).toLowerCase()}
                </span>
                {t.decidedAt && <span className="text-xs text-slate-500">{deciders.find((d) => d.id === t.decidedById)?.name}, {formatDate(t.decidedAt)}{t.comment && `: "${t.comment}"`}</span>}
              </li>
            ))}
          </ol>
          {tasks.some((t) => t.label.startsWith("Any approver")) && (
            <p className="mt-2 text-xs text-slate-500">
              &quot;Any approver&quot; means no approval rule matched this PO, so any user who may approve (Company admin, Manager, Director, Approver) can decide.
              {hasPermission(user, "admin.settings") && <> Set up rules in <Link href="/settings/approvals" className="text-blue-700 hover:underline">Settings → Approval workflows</Link>.</>}
            </p>
          )}
        </section>
      )}

      <section className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-4">
        <div><p className="text-slate-500">Supplier</p><Link href={`/suppliers/${po.supplierId}`} className="text-blue-700 hover:underline">{po.supplier.name}</Link></div>
        <div><p className="text-slate-500">Buyer</p><p>{po.buyer.name}</p></div>
        <div><p className="text-slate-500">Approval</p><p>{po.autoApproved ? "Not needed (below limit)" : approver ? `${approver.name}, ${formatDate(po.approvedAt)}` : po.status === "PENDING_APPROVAL" ? "Waiting" : "—"}</p></div>
        <div><p className="text-slate-500">Order confirmation</p><p>{po.ackAt ? `${formatDate(po.ackAt)}, ${po.ackByName}` : po.ackDueDate ? `Due by ${formatDate(po.ackDueDate)}` : "—"}</p></div>
        {po.internalNotes && <div className="sm:col-span-4"><p className="text-slate-500">Internal notes</p><p className="whitespace-pre-line">{po.internalNotes}</p></div>}
      </section>

      <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm"><PoDocument doc={doc} /></div>

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">Attachments</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center justify-between py-2">
              <a href={`/purchase-orders/${id}/attachments/${a.id}`} className="text-blue-700 hover:underline">{a.fileName}</a>
              <span className="flex items-center gap-3 text-slate-500">{Math.ceil(a.size / 1024)} KB
                {manage && (
                  <form action={poAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="remove_attachment" /><input type="hidden" name="attId" value={a.id} />
                    <button className="text-xs text-red-600 hover:underline">Remove</button></form>
                )}</span>
            </li>
          ))}
          {!attachments.length && <li className="py-2 text-slate-500">No attachments. Drawings and specifications added here are also visible to the supplier through the acknowledgement link.</li>}
        </ul>
        {manage && !["CLOSED", "CANCELLED"].includes(po.status) && (
          <form action={poAction} className="mt-2 flex flex-wrap items-center gap-2">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="upload" />
            <input type="file" name="files" multiple className="text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-50" />
            <button className={btn}>Upload</button>
            <span className="text-xs text-slate-500">Up to 10 MB per file.</span>
          </form>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">History</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {history.map((x) => (
            <li key={x.id} className="flex justify-between py-1.5">
              <span className="text-slate-700">{x.action.replace("po.", "").replace("_", " ")}{(x.details as { version?: number } | null)?.version ? ` (v${(x.details as { version: number }).version})` : ""}</span>
              <span className="text-slate-500">{x.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
