import Link from "next/link";
import { formatMoment } from "@/lib/dates";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { canOpenSuppliers, requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { PO_STATUS_LABEL, PO_STATUS_STYLE, canOpenPO, canViewPOs, formatDate, formatMoney, isoDate } from "@/lib/po";
import { PoDocument, loadPoDocument } from "@/components/po-document";
import { poAction } from "../actions";
import { CopyButton } from "./copy-button";
import { activeDeciders, activeStep, canDecide, latestRound } from "@/lib/approvals";
import { unitPrice } from "@/lib/catalog-shared";
import { ApprovalStepper } from "@/components/approval-stepper";
import { canReceivePo, poProgress, receiptsOn } from "@/lib/receipts";
import { invoiceAccess } from "@/lib/invoices";
import { DeliveriesAndInvoices, ProgressCards } from "./progress";

const btn = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
const primary = "rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800";

function Op({ id, op, label, cls = btn, confirm }: { id: string; op: string; label: string; cls?: string; confirm?: string }) {
  return (
    <form action={poAction} className="inline">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} />
      <SubmitButton className={cls} title={confirm}>{label}</SubmitButton>
    </form>
  );
}

export default async function PoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!(await canOpenPO(user, id))) return <p className="text-slate-600">You do not have access to purchase orders.</p>;
  const sp = await searchParams;
  const doc = await loadPoDocument({ id, tenantId: user.tenantId });
  if (!doc || !user.memberships.some((m) => m.companyId === doc.po.companyId)) notFound();
  const { po } = doc;
  const manage = hasPermission(user, "po.manage", po.companyId);
  const tasks = await latestRound("PURCHASE_ORDER", id);
  const active = po.status === "PENDING_APPROVAL" ? activeStep(tasks) : [];
  const waitingFor = po.status === "PENDING_APPROVAL" ? (await activeDeciders("PURCHASE_ORDER", po.id, po.createdById)).users.map((u) => u.name) : undefined;
  const decide = active.some((t) => canDecide(user, t));
  const deciders = await db.user.findMany({ where: { id: { in: tasks.map((t) => t.decidedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const [attachments, history, approver] = await Promise.all([
    db.poAttachment.findMany({ where: { poId: id }, select: { id: true, fileName: true, size: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    db.auditLog.findMany({ where: { tenantId: user.tenantId, entityType: "PurchaseOrder", entityId: id }, orderBy: { createdAt: "desc" }, take: 30 }),
    po.approvedById ? db.user.findUnique({ where: { id: po.approvedById }, select: { name: true } }) : null,
  ]);
  const lineInfo = await db.purchaseOrderLine.findMany({ where: { poId: id }, orderBy: { lineNo: "asc" }, select: { id: true, unitPrice: true, catalogItemId: true, catalogPrice: true, catalogContract: true, lineNo: true, itemNo: true, description: true, quantity: true, uom: true, dueDate: true, deliveredOn: true, category: { select: { name: true } }, glAccount: { select: { code: true, name: true } }, costCentre: { select: { code: true, name: true } } } });
  const request = po.requestId ? await db.purchaseRequest.findUnique({ where: { id: po.requestId }, select: { id: true, number: true, purpose: true, approvedById: true, autoApproved: true, userId: true, user: { select: { name: true } } } }) : null;
  // Goods receipts and invoices of this order, once it was sent.
  const progress = receiptsOn(user.tenant) && po.sentAt && po.status !== "CANCELLED" ? await poProgress(id) : null;
  const priceTask = progress && ["SENT", "ACKNOWLEDGED"].includes(po.status) ? await db.poPriceTask.findFirst({ where: { poId: id, doneAt: null }, select: { invoiceId: true, invoice: { select: { number: true } } } }) : null;
  const moving = !!progress && (progress.any || progress.invoices.length > 0); // the supplier's confirmation no longer matters
  const receive = !!progress && (await canReceivePo(user, id)), seeInvoices = !!progress && (po.buyerId === user.id || (await invoiceAccess(user)).viewAll);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const ackUrl = po.ackToken ? `${origin}/ack/${po.ackToken}` : null;
  const mail = ackUrl && po.supplier.email
    ? `mailto:${po.supplier.email}?subject=${encodeURIComponent(`Purchase order ${po.number} (version ${po.version})`)}&body=${encodeURIComponent(
      `Dear ${po.supplier.contacts[0]?.name ?? "Sir or Madam"},\n\nPlease find our purchase order ${po.number} attached.\n\nYou can view and acknowledge it here:\n${ackUrl}\n\nKind regards,\n${user.name}\n${po.company.name}`)}`
    : null;

  return (
    <div className="max-w-5xl space-y-5">
      <Link href={canViewPOs(user) ? "/purchase-orders" : "/approvals"} className="text-sm text-blue-700 hover:underline">← {canViewPOs(user) ? "Purchase orders" : "Approvals"}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-600 text-lg font-semibold text-white">{po.supplier.name.slice(0, 1).toUpperCase()}</span>
        <div><h1 className="text-2xl font-semibold text-slate-900">{po.number}</h1><p className="text-sm text-slate-600">{po.supplier.name}</p></div>
        <span className="text-sm text-slate-500">Version {po.version}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PO_STATUS_STYLE[po.status]}`}>{PO_STATUS_LABEL[po.status]}</span>
        {progress?.state && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${progress.state === "Received" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{progress.state}</span>}
        <span className="ml-auto text-lg font-semibold text-slate-900">{formatMoney(po.netTotal, po.currencyCode)} <span className="text-sm font-normal text-slate-500">net</span></span>
      </div>
      {sp.msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{sp.msg}</p>}
      {sp.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {po.status === "REJECTED" && po.rejectedReason && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">Rejected: {po.rejectedReason}</p>}
      {po.status !== "CANCELLED" && (() => {
        const stages = [["Draft", ["DRAFT", "REJECTED"]], ["Approval", ["PENDING_APPROVAL"]], ["Approved", ["APPROVED"]], ["Sent", ["SENT"]], ["Confirmed", ["ACKNOWLEDGED"]], ["Closed", ["CLOSED"]]] as const;
        const idx = stages.findIndex(([, st]) => (st as readonly string[]).includes(po.status));
        return (
          <ol className="grid grid-cols-6 gap-1 text-center text-xs">
            {stages.map(([label], i) => (
              <li key={label}>
                <div className={`h-1.5 rounded-full ${i < idx ? "bg-green-500" : i === idx ? (po.status === "REJECTED" ? "bg-red-500" : "bg-blue-600") : "bg-slate-200"}`} />
                <span className={`mt-1 block ${i === idx ? "font-semibold text-slate-900" : "text-slate-500"}`}>{i < idx ? "✓ " : ""}{label}</span>
              </li>
            ))}
          </ol>
        );
      })()}
      {(() => {
        const next = po.status === "DRAFT" ? (manage ? request?.approvedById ? "Check the lines, add the tax and submit it. The manager already approved the request, so it is not approved twice." : "Check the lines and submit it. Small orders are approved automatically." : null)
          : po.status === "REJECTED" ? (manage ? "Change it and submit it again." : null)
          : po.status === "PENDING_APPROVAL" ? (decide ? "Your approval is needed." : `Waiting for approval${active[0] ? ` by ${active[0].label}` : ""}.`)
          : po.status === "APPROVED" ? (manage ? "Approved. Send it to the supplier." : "Approved, waiting to be sent to the supplier.")
          : po.status === "SENT" && !moving ? `Waiting for the supplier to confirm${po.ackDueDate ? ` by ${formatDate(po.ackDueDate)}` : ""}.`
          : !["SENT", "ACKNOWLEDGED"].includes(po.status) ? null
          : !progress ? "Confirmed by the supplier. Enter the delivery dates below when the goods arrive, then close it."
          : !progress.complete && !po.noMoreAt ? (progress.any ? "Part of the order has arrived. The rest is entered under Goods receipt when it comes." : "Confirmed by the supplier. When the goods arrive, enter them under Goods receipt.")
          : !progress.invoices.length ? "Everything has arrived. Finance compares the invoice when it comes."
          : priceTask ? <>The invoice is cheaper than the order. {seeInvoices ? <Link href={`/invoices/${priceTask.invoiceId}`} className="font-medium text-blue-700 hover:underline">Open invoice {priceTask.invoice.number}</Link> : `Invoice ${priceTask.invoice.number}`}{po.buyerId === user.id ? " and put its price on this order with one click." : `: ${po.buyer.name} puts its price on this order.`}{progress.openInvoices.length ? " The order closes by itself after that and when Finance has marked the invoice as paid." : " The order closes by itself after that."}</>
          : progress.openInvoices.length ? "Everything has arrived. The order closes by itself when Finance has marked the invoices as paid." : "Everything has arrived. Close the order if no more invoices will come.";
        return next ? <div className="rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50 px-5 py-3 text-sm text-slate-800"><span className="mr-2 font-semibold text-blue-800">Next step</span>{next}</div> : null;
      })()}

      {progress && <ProgressCards p={progress} />}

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
        {manage && !["CLOSED", "CANCELLED"].includes(po.status) && !progress?.any && !progress?.invoices.length && <Op id={id} op="cancel" label="Cancel PO" cls="rounded-md px-3 py-2 text-sm text-red-600 hover:bg-red-50" />}
      </div>

      {decide && po.status === "PENDING_APPROVAL" && (
        <form action={poAction} className="flex flex-wrap gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <input type="hidden" name="id" value={id} />
          <input name="reason" placeholder="Comment (required to reject)" className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
          <SubmitButton name="op" value="reject" className="rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700">Reject</SubmitButton>
          <SubmitButton name="op" value="approve" className="rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800">Approve with comment</SubmitButton>
        </form>
      )}

      {ackUrl && po.status === "SENT" && !moving && (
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
          <div className="mt-3"><ApprovalStepper tasks={tasks} names={Object.fromEntries(deciders.map((d) => [d.id, d.name]))} title="" bare waitingFor={waitingFor} /></div>
          {manage && po.status === "PENDING_APPROVAL" && !!waitingFor?.length && <div className="mt-2 flex justify-end"><Op id={id} op="remind_approvers" label="Email the approvers again" cls="text-sm text-blue-700 hover:underline" /></div>}
          {tasks.some((t) => t.label.startsWith("Any approver")) && (
            <p className="mt-2 text-xs text-slate-500">
              &quot;Any approver&quot; means no approval rule matched this PO, so any user who may approve (Company admin, Manager, Director, Approver) can decide.
              {hasPermission(user, "admin.settings") && <> Set up rules in <Link href="/settings/approvals" className="text-blue-700 hover:underline">Settings → Approval workflows</Link>.</>}
            </p>
          )}
        </section>
      )}

      <section className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-4">
        <div><p className="text-slate-500">Supplier</p>{canOpenSuppliers(user) ? <Link href={`/suppliers/${po.supplierId}`} className="text-blue-700 hover:underline">{po.supplier.name}</Link> : <p>{po.supplier.name}</p>}</div>
        <div><p className="text-slate-500">Buyer</p><p>{po.buyer.name}</p></div>
        <div><p className="text-slate-500">Approval</p><p>{po.autoApproved ? "Not needed (below limit)" : approver ? `${approver.name}, ${formatDate(po.approvedAt)}` : po.status === "PENDING_APPROVAL" ? "Waiting" : "—"}</p></div>
        <div><p className="text-slate-500">Order confirmation</p><p>{po.ackAt ? `${formatDate(po.ackAt)}, ${po.ackByName}` : po.ackDueDate ? `Due by ${formatDate(po.ackDueDate)}` : "—"}</p></div>
        {request && <div className="sm:col-span-4"><p className="text-slate-500">From a catalog request</p><p>{manage ? <Link href={`/catalog/requests/${request.id}`} className="text-blue-700 hover:underline">{request.number}</Link> : request.number} of {request.user.name}: {request.purpose}. {request.autoApproved ? "No manager approval was needed (small request)." : "The manager approved it, so this PO needs no second approval while the amount is not higher."}</p></div>}
        {po.internalNotes && !request && <div className="sm:col-span-4"><p className="text-slate-500">Internal notes</p><p className="whitespace-pre-line">{po.internalNotes}</p></div>}
      </section>

      {progress && <DeliveriesAndInvoices p={progress} receive={receive} manage={manage} seeInvoices={seeInvoices} codes={new Map(lineInfo.map((l) => [l.lineNo, [l.category?.name, l.glAccount && `${l.glAccount.code} ${l.glAccount.name}`, l.costCentre && `${l.costCentre.code} ${l.costCentre.name}`].filter(Boolean).join(" · ")]))} />}

      <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm"><PoDocument doc={doc} /></div>

      <CatalogPrices lines={lineInfo} currency={po.currencyCode} />

      {!progress && <LineDetails id={id} lines={lineInfo} sent={["SENT", "ACKNOWLEDGED", "CLOSED"].includes(po.status)} manage={manage} />}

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
              <span className="text-slate-700">{x.action.replace("po.", "").replaceAll("_", " ")}{(x.details as { version?: number } | null)?.version ? ` (v${(x.details as { version: number }).version})` : ""}</span>
              <span className="text-slate-500">{formatMoment(x.createdAt)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

type LineInfo = {
  unitPrice: unknown; catalogItemId: string | null; catalogPrice: unknown; catalogContract: string | null;
  id: string; lineNo: number; itemNo: string | null; description: string; quantity: unknown; uom: string; dueDate: Date | null; deliveredOn: Date | null;
  category: { name: string } | null; glAccount: { code: string; name: string } | null; costCentre: { code: string; name: string } | null;
};

// Lines from the catalog whose price was changed on this PO, for the buyer and the approver. The supplier does not see this.
function CatalogPrices({ lines, currency }: { lines: LineInfo[]; currency: string }) {
  const listed = lines.filter((l) => l.catalogPrice != null);
  if (!listed.length) return null;
  const changed = listed.filter((l) => Number(l.catalogPrice) !== Number(l.unitPrice));
  return (
    <section className={`rounded-xl border bg-white p-4 text-sm ${changed.length ? "border-amber-300" : "border-slate-200"}`}>
      <h2 className="font-semibold text-slate-900">Catalog prices</h2>
      <p className="text-xs text-slate-500">{changed.length ? `${changed.length} line${changed.length === 1 ? " has" : "s have"} another price than the catalog. ` : `${listed.length === 1 ? "The line" : `All ${listed.length} lines`} from the catalog ${listed.length === 1 ? "has" : "have"} the catalog price. `}Only your company sees this.</p>
      {changed.length > 0 && (
        <div className="mt-2 overflow-x-auto"><table className="w-full text-left">
          <thead className="text-xs text-slate-500"><tr>{["Line", "Item", "Catalog price", "Price on this PO", "Difference"].map((x) => <th key={x} className="whitespace-nowrap py-2 pr-4 font-medium">{x}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{changed.map((l) => {
            const was = Number(l.catalogPrice), is = Number(l.unitPrice), pct = (is / was - 1) * 100;
            return <tr key={l.id}><td className="py-2 pr-4">{l.lineNo}</td><td className="py-2 pr-4">{[l.itemNo, l.description].filter(Boolean).join(" · ")}</td><td className="whitespace-nowrap py-2 pr-4 tabular-nums">{unitPrice(was, currency)}{l.catalogContract && <span className="block text-xs text-slate-500">Contract {l.catalogContract}</span>}</td><td className="whitespace-nowrap py-2 pr-4 tabular-nums">{unitPrice(is, currency)}</td><td className={`whitespace-nowrap py-2 pr-4 font-medium tabular-nums ${pct > 0 ? "text-red-700" : "text-green-700"}`}>{pct > 0 ? "+" : "−"}{Math.abs(pct).toFixed(1)}%</td></tr>;
          })}</tbody>
        </table></div>
      )}
    </section>
  );
}

// Codes and delivery dates of the lines. Only for the buyer's company, never on the supplier's copy.
function LineDetails({ id, lines, sent, manage }: { id: string; lines: LineInfo[]; sent: boolean; manage: boolean }) {
  const codes = lines.some((l) => l.category || l.glAccount || l.costCentre);
  if (!sent && !codes) return null;
  const today = isoDate(new Date());
  const edit = sent && manage;
  const table = (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left">
        <thead className="text-xs text-slate-500"><tr>{["Line", "Item", "Quantity", ...(codes ? ["Category", "GL account", "Cost centre"] : []), "Agreed date", ...(sent ? ["Delivered on", ""] : [])].map((x, i) => <th key={i} className="whitespace-nowrap py-2 pr-4 font-medium">{x}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((l) => {
            const late = l.dueDate ? Math.round(((l.deliveredOn ?? new Date(today)).getTime() - l.dueDate.getTime()) / 86_400_000) : 0;
            return (
              <tr key={l.id}>
                <td className="py-2 pr-4">{l.lineNo}</td>
                <td className="py-2 pr-4">{[l.itemNo, l.description].filter(Boolean).join(" · ")}</td>
                <td className="whitespace-nowrap py-2 pr-4">{Number(l.quantity).toLocaleString("en-GB")} {l.uom}</td>
                {codes && <><td className="py-2 pr-4">{l.category?.name ?? "–"}</td><td className="py-2 pr-4">{l.glAccount ? `${l.glAccount.code} ${l.glAccount.name}` : "–"}</td><td className="py-2 pr-4">{l.costCentre ? `${l.costCentre.code} ${l.costCentre.name}` : "–"}</td></>}
                <td className="whitespace-nowrap py-2 pr-4">{formatDate(l.dueDate) || "–"}</td>
                {sent && <td className="whitespace-nowrap py-2 pr-4">{edit ? <DateInput name={`d_${l.id}`} max={today} defaultValue={isoDate(l.deliveredOn)} aria-label={`Line ${l.lineNo} delivered on`} className="rounded-md border border-slate-300 px-2 py-1" /> : formatDate(l.deliveredOn) || "–"}</td>}
                {sent && <td className="whitespace-nowrap py-2 text-xs font-medium">{l.deliveredOn ? (!l.dueDate ? <span className="text-green-700">Delivered</span> : late > 0 ? <span className="text-red-700">{late} day{late === 1 ? "" : "s"} late</span> : <span className="text-green-700">On time</span>) : late > 0 ? <span className="text-amber-700">Overdue {late} day{late === 1 ? "" : "s"}</span> : null}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <section id="deliveries" className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <h2 className="font-semibold text-slate-900">{sent ? "Deliveries" : "Codes"}</h2>
      <p className="text-xs text-slate-500">{edit ? "Enter the day each line had completely arrived. " : ""}Only your company sees this. It is not printed on the PO.</p>
      {edit ? (
        <form action={poAction}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="deliver" />
          {table}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <SubmitButton className={btn}>Save delivery dates</SubmitButton>
            {lines.some((l) => !l.deliveredOn) && lines.length > 1 && <SubmitButton name="all" value={today} className="text-sm text-blue-700 hover:underline">All open lines arrived today</SubmitButton>}
          </div>
        </form>
      ) : table}
    </section>
  );
}
