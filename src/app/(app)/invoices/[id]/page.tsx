import Link from "next/link";
import { redirect } from "next/navigation";
import { ApprovalStepper } from "@/components/approval-stepper";
import { SubmitButton } from "@/components/submit-button";
import { activeDeciders, activeStep, canDecide, latestRound } from "@/lib/approvals";
import { hasPermission } from "@/lib/auth";
import { unitPrice } from "@/lib/catalog-shared";
import { formatMoment, isoDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { invoiceReader } from "@/lib/invoice-ai";
import { whyText } from "@/lib/invoice-mail";
import { canDecideLine, checkOf, decidersOf, doubleOf, forMeWhere, groupsOf, INVOICE_INCLUDE, invoiceSettings, invoiceWhere, otherAccount, requireInvoices, signed, statusText, withWhom } from "@/lib/invoices";
import { formatDate, formatMoney, round2 } from "@/lib/po";
import { taxWord, usesSalesTax } from "@/lib/tax";
import { canReceivePo } from "@/lib/receipts";
import { getCategoryOptions } from "@/lib/suppliers";
import { booksState, seenIn, shownLink } from "@/lib/books-sync";
import { invoiceAction } from "../actions";
import { BooksCell } from "../books-cell";
import { Badge, card, Notice, Paper, primary, secondary } from "../ui";
import { DraftForm } from "./draft-form";
import { ReadingRefresh } from "./reading-refresh";
import { LinesForm, type Row } from "./lines-form";

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const { id } = await params, sp = await searchParams, { user, access } = await requireInvoices(), seen = await invoiceWhere(user, access);
  const inv = await db.invoice.findFirst({ where: { AND: [{ id }, seen] }, include: { ...INVOICE_INCLUDE, creditFor: { select: { id: true, number: true } }, credits: { where: { status: { not: "CANCELLED" } }, select: { id: true, number: true, net: true, status: true } }, files: { select: { id: true, isMain: true, fileName: true, mime: true, createdAt: true }, orderBy: { createdAt: "asc" } }, comments: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } } } });
  if (!inv) redirect("/invoices");
  const poIds = [...new Set(inv.lines.flatMap((l) => l.poId ?? []))], credit = inv.kind === "CREDIT_NOTE", draft = inv.status === "DRAFT";
  const [mine, receipts, tasks, history, earlier, priceTasks, payer] = await Promise.all([
    db.invoice.findMany({ where: { AND: [seen, await forMeWhere(user, access)] }, orderBy: [{ dueOn: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }], select: { id: true } }),
    db.goodsReceipt.findMany({ where: { poId: { in: poIds }, cancelledAt: null }, include: { lines: true, files: { select: { id: true, poLineNo: true, fileName: true } }, createdBy: { select: { name: true } } }, orderBy: { receivedOn: "asc" } }),
    latestRound("INVOICE", id), db.auditLog.findMany({ where: { tenantId: user.tenantId, entityType: "Invoice", entityId: id }, orderBy: { createdAt: "desc" }, take: 30 }),
    inv.supplierId ? db.invoice.findMany({ where: { AND: [seen, { supplierId: inv.supplierId, id: { not: id }, status: { not: "DRAFT" } }] }, orderBy: { invoiceDate: "desc" }, take: 5, select: { id: true, number: true, invoiceDate: true, total: true, currencyCode: true, status: true, kind: true } }) : [],
    db.poPriceTask.findMany({ where: { invoiceId: id }, include: { po: { select: { number: true, buyerId: true, buyer: { select: { name: true } }, lines: { select: { lineNo: true, description: true } } } } } }),
    inv.paidById ? db.user.findUnique({ where: { id: inv.paidById }, select: { name: true } }) : null,
  ]);
  const names = Object.fromEntries((await db.user.findMany({ where: { id: { in: [...tasks.map((t) => t.decidedById), ...history.map((h) => h.userId), ...inv.lines.map((l) => l.decidedById)].filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const at = mine.findIndex((m) => m.id === id), prev = mine[at - 1] ?? (at < 0 ? undefined : null), next = at < 0 ? mine[0] : mine[at + 1], double = draft ? await doubleOf(inv) : null;
  const approve = inv.status === "IN_APPROVAL" && activeStep(tasks).some((t) => canDecide(user, t)), waitingFor = inv.status === "IN_APPROVAL" ? (await activeDeciders("INVOICE", id, inv.createdById)).users.map((u) => u.name) : undefined;
  const main = inv.files.find((f) => f.isMain), others = inv.files.filter((f) => !f.isMain), m = (v: unknown) => formatMoney(signed(inv, v), inv.currencyCode);
  const receiver = poIds.length ? (await Promise.all(poIds.map((p) => canReceivePo(user, p)))).some(Boolean) : false;
  const op = (name: string, label: string, cls = secondary) => <form action={invoiceAction}><input type="hidden" name="id" value={id} /><SubmitButton name="op" value={name} className={cls}>{label}</SubmitButton></form>;

  const plain = credit || inv.withoutPo || inv.lines.some((l) => !checkOf(l)); // nothing to compare, or cancelled
  const rows: Row[] = draft || plain ? [] : groupsOf(inv.lines).map(({ lines, first }) => {
    const c = checkOf(first)!, price = (v: number) => unitPrice(v, inv.currencyCode);
    return {
      id: first.id, item: first.description, sub: [first.itemNo ?? first.supplierPartNo, poIds.length > 1 && first.po?.number, lines.length > 1 && `${lines.length} lines on the invoice`].filter(Boolean).join(" · "),
      uom: c.uom ?? "", ordered: c.ordered, good: c.good, damaged: c.damaged, before: c.before, qty: c.qty, orderPrice: c.orderPrice === null ? null : price(c.orderPrice), price: price(c.price), pct: c.issues.includes("PRICE") || c.lower ? c.pct : 0, lower: c.lower,
      badPrice: c.issues.includes("PRICE"), badQty: c.issues.includes("QTY"), extra: c.issues.includes("EXTRA"), waiting: c.waiting, rounding: c.rounding, state: c.state, tooMuch: c.tooMuch ? formatMoney(c.tooMuch, inv.currencyCode) : null, why: whyText(c, inv.currencyCode),
      decision: first.decision, may: canDecideLine(user, access, inv, first), by: first.decision && first.decidedById ? `${names[first.decidedById] ?? ""}${first.reason ? `: ${first.reason}` : ""}` : null,
    };
  });
  const undecided = rows.filter((r) => r.state === "DIFF" && !r.decision), mayDecide = ["DIFFERENCE", "ON_HOLD", "WAITING_GOODS", "WAITING_CREDIT", "READY"].includes(inv.status) && rows.some((r) => r.may);
  const deciders = undecided.length ? (await decidersOf(inv)).map((d) => d.name).join(", ") : "";
  const orders = poIds.map((p) => inv.lines.find((l) => l.poId === p)!.po!), openTasks = priceTasks.filter((t) => !t.doneAt);

  const link = access.finance || access.viewAll ? await shownLink(inv.companyId) : null, inBooks = link && booksState(link, inv);
  // USA: the tax on the invoice counts, but Finance sees when it is more than the delivery address explains.
  const tax = taxWord(inv.company.countryCode), usa = usesSalesTax(inv.company.countryCode), slack = 0.01 * (inv.lines.length + 2) + 1e-6;
  const ordered = usa && !draft && poIds.length ? await db.purchaseOrderLine.findMany({ where: { poId: { in: poIds } }, select: { poId: true, lineNo: true, taxRate: true } }) : [];
  const rates = inv.lines.map((l) => ordered.find((o) => o.poId === l.poId && o.lineNo === l.poLineNo)?.taxRate);
  const expectedTax = ordered.length && rates.every((r) => r !== undefined) ? round2(inv.lines.reduce((a, l, i) => a + (Number(l.lineTotal) * Number(rates[i])) / 100, 0)) : null;
  const moreTax = access.viewAll && expectedTax !== null && Number(inv.vat) - expectedTax > slack;
  const account = access.viewAll && !["PAID", "CANCELLED"].includes(inv.status) ? otherAccount(inv) : null;

  return (
    <div className="max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link href="/invoices" className="text-blue-700 hover:underline">← Invoices</Link>
        {mine.length > 0 && <span className="flex items-center gap-4 text-slate-500">{at >= 0 ? `${at + 1} of ${mine.length} for you` : `${mine.length} for you`}{prev && <Link href={`/invoices/${prev.id}`} className="font-semibold text-blue-700 hover:underline">‹ Previous</Link>}{next && <Link href={`/invoices/${next.id}`} className="font-semibold text-blue-700 hover:underline">Next ›</Link>}</span>}
      </div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{credit ? "Credit note" : "Invoice"} {inv.number ?? ""} <span className="ml-1 align-middle"><Badge status={inv.status} text={statusText({ ...inv, doubled: !!double })} /></span>{!draft && <span className="ml-2 align-middle text-sm font-normal tracking-normal text-slate-500">{await withWhom(inv)}</span>}</h1>
        <p className="text-sm text-slate-600">
          {[inv.supplier?.name ?? inv.supplierName].filter(Boolean).join("")}
          {orders.map((o) => <span key={o.id}> · {hasPermission(user, "po.manage") ? <Link href={`/purchase-orders/${o.id}`} className="text-blue-700 hover:underline">{o.number}</Link> : o.number}</span>)}
          {receipts.map((r) => <span key={r.id}> · {receiver ? <Link href={`/goods-receipt/${r.id}`} className="text-blue-700 hover:underline">{r.number}</Link> : r.number}</span>)}
          {inv.withoutPo && !draft && " · no PO"}{!draft && inv.invoiceDate && ` · ${formatDate(inv.invoiceDate)}`}{!draft && inv.dueOn && ` · pay by ${formatDate(inv.dueOn)}`}
          {inv.creditFor && <> · for invoice <Link href={`/invoices/${inv.creditFor.id}`} className="text-blue-700 hover:underline">{inv.creditFor.number}</Link></>}
          {earlier.length > 0 && <> · <a href="#earlier" className="font-medium text-blue-700 hover:underline">Earlier invoices</a></>}
        </p>
      </div>
      <Notice msg={sp.msg} error={sp.error} />

      <div className={`grid gap-5 ${main ? "xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]" : ""}`}>
        <div className="min-w-0 space-y-5">
          {draft && inv.reading === "READING" && <><ReadingRefresh /><p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-slate-800">The app is reading the invoice. This takes a few seconds.</p></>}
          {draft && inv.reading === "FAILED" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800"><span>The app could not read this file. Please type the invoice, or try once more.</span>{op("read", "Read again")}</div>}
          {double && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><b>Possible double.</b> {inv.supplier?.name} already has {credit ? "credit note" : "invoice"} <Link href={`/invoices/${double.id}`} className="font-semibold underline">{double.number}</Link> for {formatMoney(double.total ?? 0, double.currencyCode)}, added {formatDate(double.createdAt)}. It is not paid twice.</p>}
          {account && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><b>{account.saved ? "Another bank account." : "New bank account."}</b> {account.saved ? `The invoice says ${account.read}, Supplier Master says ${account.saved}.` : `The invoice says that the bank account is new${account.read ? `: ${account.read}` : ""}. None is saved in Supplier Master.`} Call the supplier on a number you already know before you pay. A changed bank account is a common fraud.</p>}
          {draft && access.finance && inv.reading !== "READING" && <Draft inv={inv} main={!!main} />}

          {undecided.length > 0 && inv.status === "DIFFERENCE" && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800"><b>{undecided.length} line{undecided.length === 1 ? " does" : "s do"} not match.</b> {undecided.some((r) => r.may) ? "You ordered this, so please decide." : `${deciders} decides.`}</p>}
          {["WAITING_GOODS", "ON_HOLD", "WAITING_CREDIT"].includes(inv.status) && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800">{inv.status === "WAITING_GOODS" ? "Not all goods are here yet. The app compares again by itself when they arrive. Nothing is paid before that." : inv.status === "ON_HOLD" ? "This invoice is on hold and is not paid until the buyer accepts or rejects the line." : "The supplier was asked for a credit note. When Finance adds it and connects it with this invoice, both go to the payment list."}</p>}
          {inv.status === "REJECTED" && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Not approved: {tasks.find((t) => t.status === "REJECTED")?.comment}. Finance corrects or cancels the invoice.</p>}
          {inv.status === "PAID" && <p className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{credit ? "Used" : "Paid"} on {formatDate(inv.paidOn)}{payer ? `, marked by ${payer.name}` : seenIn(inv)}.</p>}
          {inBooks && <form className="flex flex-wrap items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm"><b className="text-slate-900">{inBooks.program}</b><BooksCell id={id} x={inBooks} from="invoice" may={access.finance} /></form>}

          {openTasks.map((t) => {
            const may = t.po.buyerId === user.id || access.admin, line = t.po.lines.find((l) => l.lineNo === t.poLineNo);
            return (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-slate-800">
                <span><b>Lower price: {line?.description}.</b> The invoice says {unitPrice(Number(t.newPrice), inv.currencyCode)}, {t.po.number} says {unitPrice(Number(t.oldPrice), inv.currencyCode)}. The invoice is paid as it is. {may ? "Please lower the price on the order." : `${t.po.buyer.name} lowers the price on the order.`}</span>
                {may && <form action={invoiceAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="taskId" value={t.id} /><SubmitButton name="op" value="lower_price" className={primary}>Put {unitPrice(Number(t.newPrice), inv.currencyCode)} on {t.po.number}</SubmitButton></form>}
              </div>
            );
          })}

          {rows.length > 0 && <LinesForm key={`${inv.updatedAt.getTime()}`} invoiceId={id} rows={rows} edit={mayDecide} supplier={inv.supplier?.name ?? "The supplier"} />}
          {!draft && plain && inv.lines.length > 0 && (
            <section className={`${card} overflow-x-auto`}><table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-500"><tr>{["Item", "Quantity", `Without ${tax}`].map((h, i) => <th key={h} className={`border-b border-slate-200 pb-2 pr-4 font-medium ${i === 2 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{inv.lines.map((l) => <tr key={l.id}><td className="py-2.5 pr-4 font-medium text-slate-900">{l.description}</td><td className="py-2.5 pr-4">{Number(l.quantity).toLocaleString("en-GB")} {l.uom}</td><td className="py-2.5 pr-4 text-right tabular-nums">{m(l.lineTotal)}</td></tr>)}</tbody>
            </table></section>
          )}
          {!draft && <div className="grid gap-4 sm:grid-cols-3">{([[`Without ${tax}`, inv.net], [usa ? "Sales tax" : Number(inv.net) ? `VAT ${(Math.round((Number(inv.vat) / Number(inv.net)) * 1000) / 10).toLocaleString("en-GB")}%` : "VAT", inv.vat], ["Total", inv.total]] as const).map(([l, v]) => <div key={l} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">{l}</p><p className="font-semibold tabular-nums text-slate-900">{m(v)}</p>{l === "Sales tax" && expectedTax !== null && <p className="text-xs text-slate-500">{moreTax || Math.abs(Number(inv.vat) - expectedTax) > slack ? `The order expects ${m(expectedTax)}` : "Matches the order"}</p>}</div>)}</div>}
          {moreTax && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800"><b>More sales tax than expected.</b> The supplier charges {m(inv.vat)}, the order expects {m(expectedTax)}. This does not stop the invoice. Please check the rate of the delivery address, or ask the supplier.</p>}
          {inv.credits.length > 0 && <p className="text-sm text-slate-600">Credit notes: {inv.credits.map((c, i) => <span key={c.id}>{i > 0 && ", "}<Link href={`/invoices/${c.id}`} className="text-blue-700 hover:underline">{c.number ?? "not checked yet"}</Link>{c.net !== null && ` (${formatMoney(c.net, inv.currencyCode)} without ${tax})`}</span>)}</p>}

          {tasks.length > 0 && !draft && (
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Approval</h2>
              <p className="text-sm text-slate-600">{inv.withoutPo ? "This invoice has no purchase order, so somebody has to confirm it." : "The buyer accepted a difference that is larger than a buyer may accept alone."}</p>
              <div className="mt-3"><ApprovalStepper tasks={tasks} names={names} title="" bare waitingFor={waitingFor} /></div>
              {approve && <form action={invoiceAction} className="mt-4 flex flex-wrap gap-2"><input type="hidden" name="id" value={id} /><input name="comment" aria-label="Comment" placeholder="Comment (needed to say no)" maxLength={1000} className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
                <SubmitButton name="op" value="reject" className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Do not approve</SubmitButton><SubmitButton name="op" value="approve" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800">Approve</SubmitButton></form>}
            </section>
          )}

          <section className={card}>
            <h2 className="font-semibold text-slate-900">Comments and files</h2>
            {inv.note && <p className="mt-2 text-sm text-slate-700">Note from Finance: {inv.note}</p>}
            <ul className="mt-2 space-y-3 text-sm">
              {receipts.flatMap((r) => r.lines.filter((l) => Number(l.damaged) > 0).map((l) => <li key={l.id}><b className="text-slate-900">{r.createdBy.name}</b> <span className="text-slate-500">{formatDate(r.receivedOn)}, {r.number}</span><p className="text-slate-700">{l.description}: {Number(l.damaged).toLocaleString("en-GB")} {l.uom} damaged or wrong. {l.reason} {r.files.filter((f) => f.poLineNo === l.poLineNo).map((f) => <a key={f.id} href={`/goods-receipt/files/${f.id}`} target="_blank" rel="noreferrer" className="ml-1 text-blue-700 hover:underline">Photo</a>)}</p></li>))}
              {inv.comments.map((c) => <li key={c.id}><b className="text-slate-900">{c.user.name}</b> <span className="text-slate-500">{formatDate(c.createdAt)}</span><p className="whitespace-pre-line break-words text-slate-700">{c.text}</p></li>)}
              {[...receipts.flatMap((r) => r.files.filter((f) => f.poLineNo === null).map((f) => ({ id: f.id, href: `/goods-receipt/files/${f.id}`, name: `Delivery note ${r.deliveryNoteNo ?? f.fileName}` }))), ...others.map((f) => ({ id: f.id, href: `/invoices/${id}/file/${f.id}`, name: f.fileName }))].map((f) => <li key={f.id}><a href={f.href} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">{f.name}</a></li>)}
            </ul>
            <form action={invoiceAction} className="mt-3 flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="comment" />
              <input name="comment" aria-label="Write a comment" placeholder="Write a comment…" maxLength={1000} className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
              <input type="file" name="files" multiple aria-label="Add files" accept="image/jpeg,image/png,image/webp,application/pdf" className="max-w-56 text-xs text-slate-600 file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-2.5 file:py-1.5 file:text-xs file:font-medium" /><SubmitButton className={secondary}>Add</SubmitButton></form>
          </section>

          {access.finance && !["PAID", "CANCELLED"].includes(inv.status) && !draft && (
            <section className="space-y-3">
              <div className="flex flex-wrap gap-2">{op("correct", "Correct the invoice")}{["DIFFERENCE", "IN_APPROVAL"].includes(inv.status) && op("remind", "Send a reminder")}</div>
              <form action={invoiceAction} className="flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={id} /><input name="comment" required maxLength={500} aria-label="Why cancel" placeholder="Why cancel it? For example: the supplier sent a new invoice" className="min-w-60 max-w-md flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" /><SubmitButton name="op" value="cancel" className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Cancel this invoice</SubmitButton></form>
            </section>
          )}
          {access.finance && inv.status === "PAID" && op("unpay", "Take back the payment mark")}

          {earlier.length > 0 && <section id="earlier" className={card}><h2 className="font-semibold text-slate-900">Earlier invoices of {inv.supplier?.name}</h2><ul className="mt-2 divide-y divide-slate-100 text-sm">{earlier.map((e) => <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-2"><Link href={`/invoices/${e.id}`} className="font-medium text-blue-700 hover:underline">{e.number}</Link><span className="text-slate-500">{formatDate(e.invoiceDate)}</span><Badge status={e.status} /><span className="tabular-nums">{formatMoney(signed(e, e.total), e.currencyCode)}</span></li>)}</ul><Link href={`/invoices/search?supplier=${inv.supplierId}&supplierText=${encodeURIComponent(inv.supplier!.name)}`} className="mt-2 inline-block text-sm text-blue-700 hover:underline">All invoices of this supplier</Link></section>}
          {!draft && <section className={card}><h2 className="font-semibold text-slate-900">History</h2><ul className="mt-2 divide-y divide-slate-100 text-sm">{history.map((h) => <li key={h.id} className="flex justify-between gap-3 py-1.5"><span className="text-slate-700">{HISTORY[h.action] ?? h.action.replace(/[._]/g, " ")}{h.userId && names[h.userId] ? `, ${names[h.userId]}` : ""}</span><span className="text-slate-500">{formatMoment(h.createdAt)}</span></li>)}</ul></section>}
        </div>
        {main && <div className="min-w-0 xl:sticky xl:top-4 xl:self-start"><Paper invoiceId={id} file={main} /></div>}
      </div>
    </div>
  );
}

const HISTORY: Record<string, string> = {
  "invoice.uploaded": "Uploaded", "invoice.checked": "Checked by Finance", "invoice.decided": "Lines decided", "invoice.credit_requested": "Supplier asked for a credit note", "invoice.approved": "Approved", "invoice.rejected": "Not approved",
  "invoice.opened_again": "Opened again to correct it", "invoice.cancelled": "Cancelled", "invoice.paid": "Marked as paid", "invoice.payment_undone": "Payment mark taken back",
  "invoice.xero_sent": "Sent to Xero", "invoice.xero_found": "Already in Xero, now connected", "invoice.xero_removed": "Removed from Xero", "invoice.xero_paid": "Paid in Xero", "invoice.xero_no_file": "The file could not be added in Xero",
  "invoice.quickbooks_sent": "Sent to QuickBooks", "invoice.quickbooks_found": "Already in QuickBooks, now connected", "invoice.quickbooks_removed": "Removed from QuickBooks", "invoice.quickbooks_paid": "Paid in QuickBooks", "invoice.quickbooks_no_file": "The file could not be added in QuickBooks",
};

type Inv = Awaited<ReturnType<typeof db.invoice.findFirstOrThrow<{ include: typeof INVOICE_INCLUDE }>>>;
async function Draft({ inv, main }: { inv: Inv; main: boolean }) {
  const { companyId } = inv, codes = { where: { companyId, isActive: true }, orderBy: { code: "asc" as const } };
  const [s, currencies, cats, gls, ccs, deps, people] = await Promise.all([
    invoiceSettings(companyId), db.currency.findMany({ orderBy: { code: "asc" } }), getCategoryOptions(inv.tenantId), db.glAccount.findMany(codes), db.costCentre.findMany(codes), db.department.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
    db.membership.findMany({ where: { companyId, user: { isActive: true }, role: { permissions: { has: "approval.decide" }, key: { not: "legal" } } }, include: { user: true, role: true }, orderBy: { user: { name: "asc" } } }),
  ]);
  const n = (v: unknown) => (v === null ? "" : String(Number(v))), opt = (x: { id: string; code: string; name: string }) => ({ value: x.id, label: `${x.code} ${x.name}` });
  return (
    <>
      {!main && <form action={invoiceAction} className={`${card} flex flex-wrap items-center gap-3 text-sm`}><input type="hidden" name="id" value={inv.id} /><span className="font-medium text-slate-700">PDF or photo of the invoice</span><input type="file" name="file" required accept="image/jpeg,image/png,image/webp,application/pdf" className="text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium" /><SubmitButton name="op" value="attach" className={secondary}>Add the file</SubmitButton><span className="text-slate-500">Add it first: the form below is not saved by this button.</span></form>}
      <DraftForm key={inv.reading} id={inv.id} deletable={!inv.checkedAt} canRead={main && invoiceReader()} read={inv.reading === "DONE"} printedOrders={inv.unsure.includes("po_numbers") ? ((inv.readValue as { po_numbers?: string[] } | null)?.po_numbers ?? []).join(", ") : ""} unsure={inv.unsure} needsApprover={s.withoutPo !== "FINANCE"} thenFinance={s.withoutPo !== "MANAGER"} tax={taxWord(inv.company.countryCode)}
        options={{ currencies: currencies.map((c) => c.code), categories: cats.map(opt), glAccounts: gls.map(opt), costCentres: ccs.map(opt), departments: deps.map((d) => ({ value: d.id, label: d.name })), approvers: people.map((p) => ({ value: p.userId, label: `${p.user.name} (${p.role.name})` })) }}
        value={{
          kind: inv.kind, supplierId: inv.supplierId ?? "", supplierText: inv.supplier?.name ?? "", printedSupplier: inv.supplierName ?? "", number: inv.number ?? "", invoiceDate: isoDate(inv.invoiceDate), dueOn: isoDate(inv.dueOn), currencyCode: inv.currencyCode, net: n(inv.net), vat: n(inv.vat), total: n(inv.total),
          withoutPo: inv.withoutPo, approverId: inv.approverId ?? "", creditForId: inv.creditForId ?? "", notDouble: inv.notDouble, note: inv.note ?? "",
          lines: inv.lines.map((l) => ({ description: l.description, itemNo: l.itemNo ?? "", supplierPartNo: l.supplierPartNo ?? "", quantity: n(l.quantity), uom: l.uom ?? "", lineTotal: n(l.lineTotal), order: l.poId ? `${l.poId}|${l.poLineNo}` : "", categoryId: l.categoryId ?? "", glAccountId: l.glAccountId ?? "", costCentreId: l.costCentreId ?? "", departmentId: l.departmentId ?? "", projectNo: l.projectNo ?? "" })),
        }} />
    </>
  );
}
