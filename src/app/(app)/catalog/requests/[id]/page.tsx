import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeDeciders, activeStep, canDecide, latestRound, otherDeciders } from "@/lib/approvals";
import { canShop, canUseCatalog } from "@/lib/catalog";
import { unitPrice } from "@/lib/catalog-shared";
import { today } from "@/lib/dates";
import { formatDate, formatMoney, PO_STATUS_LABEL } from "@/lib/po";
import { receiptsOn } from "@/lib/receipts";
import { blockedSuppliers, canSeeRequest, isBuyerOf, lineSum, poForEmployee, progress, REQUEST_INCLUDE, requestGroups } from "@/lib/requests";
import { APPROVAL_NOTE, APPROVAL_STEPS } from "@/lib/help";
import { ratesTo } from "@/lib/shop";
import { ApprovalStepper } from "@/components/approval-stepper";
import { HelpText } from "@/components/page-help";
import { Hint, What } from "@/components/hint";
import { SubmitButton } from "@/components/submit-button";
import { Picture } from "../../picture";
import { Notice, card, num, primary, secondary } from "../../ui";
import { requestAction } from "../actions";
import { Steps, Tag } from "../parts";

const field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900";

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser(), { id } = await params, sp = await searchParams;
  const r = canShop(user) ? await db.purchaseRequest.findFirst({ where: { id, tenantId: user.tenantId }, include: REQUEST_INCLUDE }) : null;
  if (!r || !(await canSeeRequest(user, r))) notFound();
  const mine = r.userId === user.id, buyer = isBuyerOf(user, r.companyId), question = r.status === "ASKED" || r.status === "ANSWERED", open = r.status === "IN_APPROVAL";
  const [tasks, waiting, blocked, department] = await Promise.all([
    latestRound("PURCHASE_REQUEST", id), open ? activeDeciders("PURCHASE_REQUEST", id, r.userId) : null, open ? blockedSuppliers(user.tenantId, r) : [],
    r.departmentId ? db.department.findUnique({ where: { id: r.departmentId }, select: { name: true } }) : null,
  ]);
  const task = open ? activeStep(tasks).find((t) => canDecide(user, t)) : undefined, decides = !!task && (!mine || (await otherDeciders(task, user.id)) === 0);
  const names = Object.fromEntries((await db.user.findMany({ where: { id: { in: [...tasks.map((t) => t.decidedById), r.commentById].filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const p = progress(r, waiting?.users.map((u) => u.name).join(" or ")), groups = requestGroups(r), first = r.user.name.split(" ")[0];
  // What this approver's team was allowed to buy this month, with this request.
  const month = new Date(Date.UTC(today().getUTCFullYear(), today().getUTCMonth(), 1));
  const team = decides ? await db.purchaseRequest.aggregate({ where: { companyId: r.companyId, status: "APPROVED", approvedAt: { gte: month }, user: { managerId: user.id } }, _sum: { total: true } }) : null;
  const rates = decides ? await ratesTo(r.currencyCode, r.lines.map((l) => l.currencyCode)) : {}, atContract = r.lines.filter((l) => l.contractNumber).reduce((a, l) => a + lineSum(l) * (rates[l.currencyCode] ?? 0), 0);
  const hidden = <input type="hidden" name="id" value={id} />, own = (v: unknown) => formatMoney(v, r.currencyCode);
  const [back, label] = decides ? ["/approvals", "Approvals"] : mine || buyer ? ["/catalog/requests", mine && !canUseCatalog(user) ? "My requests" : "Requests"] : ["/approvals", "Approvals"];

  return (
    <div className="max-w-5xl space-y-5">
      <Link href={back} className="text-sm text-blue-700 hover:underline">← {label}</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{decides ? `Approve ${r.number}` : question ? `Question ${r.number}` : r.number}</h1>
          <p className="mt-1 text-sm text-slate-600">{[r.user.name, department?.name, !question && r.purpose, `sent ${formatDate(r.submittedAt)}`].filter(Boolean).join(" · ")}</p>
          <p className="mt-2"><Tag p={p} /></p>
        </div>
        {!question && <div className="text-right"><p className="text-xs text-slate-500">Total without tax</p><p className="text-2xl font-bold tabular-nums text-slate-900">{r.total === null ? groups.map((g) => formatMoney(g.net, g.currency)).join(" + ") : own(r.total)}</p></div>}
      </div>
      <Notice msg={sp.msg} error={sp.error} />
      {p.steps && !decides && <section className={`${card} !pt-1`}><Steps p={p} /></section>}
      {r.comment && r.status !== "ASKED" && !question && <p className="rounded-xl bg-orange-50 px-4 py-3 text-sm text-slate-800">{(r.commentById && names[r.commentById]) ?? "Comment"}: “{r.comment}”</p>}

      {question ? (
        <section className={`${card} space-y-3 text-sm`}>
          <p className="whitespace-pre-line break-words text-base text-slate-900">{r.purpose}</p>
          {r.neededBy && <p className="text-slate-500">Needed by {formatDate(r.neededBy)}</p>}
          {r.status === "ANSWERED" && <p className="whitespace-pre-line break-words rounded-xl bg-green-50 px-4 py-3 text-slate-800"><b className="block">{(r.commentById && names[r.commentById]) ?? "The buyer"} answered</b>{r.comment}</p>}
          {buyer && (
            <form action={requestAction} className="space-y-3 border-t border-slate-100 pt-4">{hidden}
              <label className="block font-medium text-slate-700">{r.status === "ASKED" ? "Your answer" : "Change the answer"}<textarea name="comment" required rows={4} maxLength={1000} defaultValue={r.status === "ANSWERED" ? r.comment ?? "" : ""} placeholder="For example: I added it to the catalog as KB-160, you can order it there now." className={field} /></label>
              <div className="flex flex-wrap items-center gap-3"><SubmitButton name="op" value="answer" className={primary}>Send the answer</SubmitButton><Link href="/catalog/new" className={secondary}>Add an item to the catalog</Link><What about="answer a question">If you find the product, add it to the catalog first. The employee can then order it in the shop, and the manager approves it as usual.</What></div>
            </form>
          )}
        </section>
      ) : (
        <section className={`${card} text-sm`}>
          <h2 className="text-base font-semibold text-slate-900">{r.lines.length} product{r.lines.length === 1 ? "" : "s"}</h2>
          <ul className="mt-2 divide-y divide-slate-100">
            {r.lines.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 py-3">
                <Picture src={l.imageUrl} name={l.description} className="h-14 w-14" />
                <div className="min-w-40 flex-1">{l.itemId ? <Link href={`/catalog/shop/${l.itemId}`} className="font-semibold text-slate-900 hover:underline">{l.description}</Link> : <span className="font-semibold text-slate-900">{l.description}</span>}
                  <p className="text-xs text-slate-500">{l.supplierName} · {l.supplierPartNo} · {unitPrice(Number(l.unitPrice), l.currencyCode)} / {l.unit}{l.contractNumber && <span className="ml-1 font-medium text-green-700">Contract price</span>}</p></div>
                <span className="text-slate-700">{num(Number(l.quantity))} {l.unit}</span>
                <b className="w-24 text-right tabular-nums text-slate-900">{formatMoney(lineSum(l), l.currencyCode)}</b>
              </li>
            ))}
          </ul>
          {(r.neededBy || r.shipTo) && <p className="whitespace-pre-line border-t border-slate-100 pt-3 text-slate-500">{[r.neededBy && `Needed by ${formatDate(r.neededBy)}`, r.shipTo && `Deliver to ${r.shipTo.replace(/\s*\n\s*/g, ", ")}`].filter(Boolean).join(" · ")}</p>}
        </section>
      )}

      {decides && (
        <>
          <section className={`${card} grid gap-4 text-sm sm:grid-cols-3`}>
            <div><p className="text-slate-500">Suppliers</p><p className={`mt-1 font-semibold ${blocked.length ? "text-red-700" : "text-slate-900"}`}>{blocked.length ? `${blocked.join(", ")}: no longer approved` : `${new Set(r.lines.map((l) => l.supplierId)).size}, all approved`}</p></div>
            <div><p className="text-slate-500">At contract price <What about="contract price">These products have a price that is agreed in a signed contract with the supplier.</What></p><p className="mt-1 font-semibold text-slate-900">{r.total === null ? "–" : `${own(atContract)} of ${own(r.total)}`}</p></div>
            <div><p className="text-slate-500">Your team this month, with this one <What about="your team this month">All catalog requests of the people who report to you that were approved this month, plus this request.</What></p><p className="mt-1 font-semibold text-slate-900">{own(Number(team?._sum.total ?? 0) + Number(r.total ?? 0))}</p></div>
          </section>
          <form action={requestAction} className="rounded-2xl border border-blue-300 bg-blue-50 p-5 text-sm">
            {hidden}
            <label className="block font-medium text-slate-700">Comment (needed when you send it back or reject it)<textarea name="comment" rows={2} maxLength={500} className={field} /></label>
            <div className="mt-3 flex flex-wrap gap-2">
              <SubmitButton name="op" value="approve" className={primary}>Approve</SubmitButton>
              <SubmitButton name="op" value="send_back" className={secondary}>{`Send back to ${first}`}</SubmitButton>
              <SubmitButton name="op" value="reject" className="rounded-lg border border-red-200 bg-white px-4 py-2 font-semibold text-red-700 hover:bg-red-50">Reject</SubmitButton>
            </div>
            <p className="mt-3 text-slate-600">After your approval, the buyer gets {groups.length === 1 ? "a draft PO" : `${groups.length} draft POs`}: {groups.map((g) => `${g.supplierName} ${formatMoney(g.net, g.currency)}`).join(", ")}. You do not have to approve {groups.length === 1 ? "it" : "them"} again.</p>
            <p className="mt-2"><Hint wide label={<span className="font-medium text-blue-700">ⓘ How does this work?</span>}><HelpText help={{ title: "From the request to the order", steps: APPROVAL_STEPS, note: APPROVAL_NOTE }} /></Hint></p>
          </form>
        </>
      )}

      {r.pos.length > 0 && (
        <section className={`${card} text-sm`}>
          <h2 className="font-semibold text-slate-900">Orders</h2>
          <ul className="mt-1 divide-y divide-slate-100">{r.pos.map((o) => <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><span>{buyer ? <Link href={`/purchase-orders/${o.id}`} className="font-medium text-blue-700 hover:underline">{o.number}</Link> : <b className="font-medium">{o.number}</b>} {o.supplier.name}</span><span className="text-slate-600">{buyer ? PO_STATUS_LABEL[o.status] : poForEmployee(o)}{r.userId === user.id && receiptsOn(user.tenant) && o.sentAt && ["SENT", "ACKNOWLEDGED"].includes(o.status) && !o.lines.every((l) => l.deliveredOn) && <> · <Link href={`/goods-receipt/order/${o.id}`} className="font-medium text-blue-700 hover:underline">It arrived</Link></>}</span></li>)}</ul>
        </section>
      )}
      {tasks.length > 0 && !decides && r.status !== "DRAFT" && <ApprovalStepper tasks={tasks} names={names} title="Approval" waitingFor={waiting?.users.map((u) => u.name)} />}

      {mine && (
        <form action={requestAction} className="flex flex-wrap gap-2">{hidden}
          {r.status === "DRAFT" && !canUseCatalog(user) && <SubmitButton name="op" value="change" className={primary}>Change and send again</SubmitButton>}
          {["APPROVED", "REJECTED"].includes(r.status) && <SubmitButton name="op" value="again" className={secondary}>Order the same again</SubmitButton>}
          {open && <><SubmitButton name="op" value="take_back" className={secondary}>Take back to change it</SubmitButton><SubmitButton name="op" value="remind" className={secondary}>Remind the approver</SubmitButton></>}
          {["DRAFT", "ASKED"].includes(r.status) && <SubmitButton name="op" value="delete" className="rounded-lg px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Delete</SubmitButton>}
        </form>
      )}
    </div>
  );
}
