import Link from "next/link";
import { redirect } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { seenIn, shownLink } from "@/lib/books-sync";
import { claimState } from "@/lib/claims-sync";
import { db } from "@/lib/db";
import { ApprovalStepper } from "@/components/approval-stepper";
import { SubmitButton } from "@/components/submit-button";
import { activeDeciders, activeStep, canDecide, latestRound, otherDeciders } from "@/lib/approvals";
import { today } from "@/lib/dates";
import { canSeeDoc, canSend, checkExpenses, describe, EXPENSE_INCLUDE, requireExpenses, toPay } from "@/lib/expenses";
import { fullDate, longDate, PAID_WITH, plural, policyText, readVat, sum, unitLabel, waitingText } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { BooksCell } from "../../../invoices/books-cell";
import { claimAction, claimBooksAction, expenseAction, payAction, sendExpenses } from "../../actions";
import { card, field, Notice, primary, Problems, Receipt, secondary, Status } from "../../ui";

export default async function ClaimPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string; show?: string }> }) {
  const { id } = await params, sp = await searchParams;
  const { user, access, company, settings } = await requireExpenses();
  const c = await db.expenseClaim.findFirst({ where: { id, tenantId: user.tenantId }, include: { user: true, department: true, expenses: { include: EXPENSE_INCLUDE, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }] } } });
  if (!c || !(await canSeeDoc(user, access, "EXPENSE", c))) redirect("/expenses");
  const mine = c.userId === user.id, draft = c.status === "DRAFT", finance = access.finance && access.companyId === c.companyId;
  const [tasks, waiting, checks] = await Promise.all([
    latestRound("EXPENSE", id), c.status === "IN_APPROVAL" ? activeDeciders("EXPENSE", id, c.userId) : null,
    draft ? checkExpenses(c.expenses, settings, company.currencyCode) : null,
  ]);
  const link = finance ? await shownLink(c.companyId) : null, books = link && claimState(link, settings, c);
  const task = c.status === "IN_APPROVAL" ? activeStep(tasks).find((t) => canDecide(user, t)) : undefined;
  const decides = !!task && (!mine || (await otherDeciders(task, user.id)) === 0);
  const names = Object.fromEntries((await db.user.findMany({ where: { id: { in: [...tasks.map((t) => t.decidedById), c.paidById].filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const money = (v: unknown) => formatMoney(v, c.currencyCode);
  const totals = (e: (typeof c.expenses)[number]) => (draft ? checks!.get(e.id)!.total : Number(e.companyAmount));
  const total = draft ? sum(c.expenses.map((e) => totals(e) ?? 0)) : Number(c.total), pay = toPay(c), notOwn = draft ? 0 : Number(c.total) - Number(c.payable);
  const show = c.expenses.find((e) => e.id === sp.show && e.file) ?? c.expenses.find((e) => e.file);
  const warnings = c.expenses.reduce((n, e) => n + e.warnings.length, 0);
  const nothing = c.status === "PAID" && !c.paidOn;
  const stages = ["Sent", "Approval", "To be paid", "Paid"], at = { DRAFT: 0, IN_APPROVAL: 1, REJECTED: 1, APPROVED: 2, PAID: 4 }[c.status];
  const when = c.status === "IN_APPROVAL" ? (pay > 0 ? waitingText(settings, money(pay), today(), mine ? undefined : c.user.name) : Number(c.advance) > 0 ? "The money paid in advance covers this claim, so there is nothing more to pay." : "Nothing was paid with own money, so there is nothing to pay back.")
    : c.status === "APPROVED" ? `${mine ? "You get" : `${c.user.name} gets`} ${money(pay)} on ${longDate(c.dueOn!)}.`
    : c.status === "PAID" ? (c.paidOn ? `${money(pay)} paid on ${fullDate(c.paidOn)}${c.paidById && names[c.paidById] ? ` by ${names[c.paidById]}` : !c.paidById ? seenIn(c) : ""}.` : Number(c.advance) > 0 ? "Approved. The money paid in advance covers it." : "Approved. There is nothing to pay back.")
    : c.status === "REJECTED" ? "Rejected. It will not be paid." : policyText(settings);
  const hidden = <input type="hidden" name="id" value={id} />;

  return (
    <div className="max-w-6xl space-y-5">
      <Link href={mine ? "/expenses" : decides ? "/approvals" : access.viewAll ? "/expenses/claims" : "/approvals"} className="text-sm text-blue-700 hover:underline">← {mine ? "My expenses" : decides || !access.viewAll ? "Approvals" : "All claims"}</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{c.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">{c.number} · {c.user.name}{c.department ? `, ${c.department.name}` : ""}{c.submittedAt && !draft ? ` · sent ${fullDate(c.submittedAt)}` : ""} <Status status={c.status} sentBack={draft && !!c.comment} nothingToPay={nothing} /></p>
        </div>
        {!draft && <a href={`/expenses/claims/${id}/pdf`} className={secondary}>Download PDF</a>}
      </div>
      <Notice msg={sp.msg} error={sp.error} />
      {draft && c.comment && <p role="status" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">Sent back: “{c.comment}”</p>}

      <section className={card}>
        <ol className="flex">
          {stages.map((s, i) => {
            const done = i < at, now = i === at && !draft && c.status !== "REJECTED", bad = c.status === "REJECTED" && i === 1;
            return (
              <li key={s} aria-current={now ? "step" : undefined} className="flex-1 text-center">
                <span className={`mx-0.5 block h-2 rounded-full ${bad ? "bg-red-500" : done ? "bg-green-500" : now ? "bg-amber-400" : "bg-slate-200"}`} />
                <span className={`mt-1.5 block text-xs ${now || bad ? "font-semibold text-slate-900" : "text-slate-500"}`}>{bad ? "Rejected" : s}</span>
              </li>
            );
          })}
        </ol>
        <p className="mt-4 text-lg font-medium text-slate-900">{when}</p>
        <p className="mt-1 text-sm text-slate-600">
          Total {money(total)}{notOwn > 0 ? ` · ${money(notOwn)} paid by company card or by the company` : ""}{Number(c.advance) > 0 ? ` · ${money(c.advance)} already paid in advance` : ""}{c.status === "IN_APPROVAL" || c.status === "APPROVED" ? ` · ${warnings ? plural(warnings, "warning") : "no warnings"}` : ""}{c.autoApproved ? " · approved automatically (small claim without warnings)" : ""}
        </p>
      </section>

      {decides && (
        <form action={claimAction} className="rounded-2xl border border-blue-300 bg-blue-50 p-5 text-sm">
          {hidden}
          <h2 className="font-semibold text-slate-900">Your decision</h2>
          <label className="mt-2 block text-slate-700">Comment (needed to send back or reject)<textarea name="comment" rows={2} maxLength={500} className={field} /></label>
          <div className="mt-3 flex flex-wrap gap-2">
            <SubmitButton name="op" value="approve" className="rounded-lg bg-green-700 px-4 py-2 font-semibold text-white hover:bg-green-800">{`Approve ${money(c.total)}`}</SubmitButton>
            <SubmitButton name="op" value="send_back" className={secondary}>Send back to correct</SubmitButton>
            <SubmitButton name="op" value="reject" className="rounded-lg px-4 py-2 font-semibold text-red-700 hover:bg-red-100">Reject</SubmitButton>
          </div>
        </form>
      )}

      <div className={`grid gap-5 ${show ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]" : ""}`}>
        <section className="h-fit overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <ul className="divide-y divide-slate-100">
            {c.expenses.map((e) => {
              const value = totals(e), foreign = e.currencyCode !== c.currencyCode, vat = readVat(e.vat);
              return (
                <li key={e.id} className={`px-4 py-3 text-sm ${show?.id === e.id ? "bg-blue-50/60" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-medium text-slate-900">{describe(e)}</p>
                      <p className="text-xs text-slate-500">{[e.type?.name, e.spentOn && fullDate(e.spentOn), e.type?.isDistance ? `${Number(e.distance)} ${unitLabel(e.distanceUnit)} × ${Number(e.distanceRate)}` : PAID_WITH.find((p) => p.key === e.paidWith)!.short, e.type?.limitPer === "NIGHT" && e.units > 1 ? `${e.units} nights` : "", e.type?.limitPer === "PERSON" ? `${plural(e.units, "person", "persons")}` : "", e.trip?.title, e.costCentre && `Cost centre ${e.costCentre.code}`, e.projectNo && `Project ${e.projectNo}`].filter(Boolean).join(" · ")}</p>
                      {e.note && <p className="text-xs text-slate-600">{e.note}</p>}
                      {e.guests && <p className="text-xs text-slate-600">Guests: {e.guests}</p>}
                      {vat.length > 0 && <p className="text-xs text-slate-500">VAT: {vat.map((v) => `${v.rate}% ${formatMoney(v.amount, e.currencyCode)}`).join(", ")}</p>}
                      <Problems list={draft ? checks!.get(e.id)!.problems : e.warnings.map((text) => ({ level: "warn" as const, text }))} />
                    </div>
                    <div className="ml-auto text-right tabular-nums">
                      <p className="font-semibold text-slate-900">{value === null ? "–" : money(value)}</p>
                      {(foreign || Number(e.privateAmount) > 0) && e.amount !== null && <p className="text-xs text-slate-500">{formatMoney(e.amount, e.currencyCode)}{Number(e.privateAmount) > 0 ? `, ${formatMoney(e.privateAmount, e.currencyCode)} private` : ""}</p>}
                      <p className="mt-1 text-xs">
                        {e.file ? <Link href={`/expenses/claims/${id}?show=${e.id}`} scroll={false} className="text-blue-700 hover:underline">{show?.id === e.id ? "Receipt shown" : "Show receipt"}</Link> : <span className="text-slate-400">{e.type?.isDistance ? "" : "No receipt"}</span>}
                        {mine && draft && <Link href={`/expenses/${e.id}`} className="ml-3 text-blue-700 hover:underline">Change</Link>}
                      </p>
                      {mine && draft && c.expenses.length > 1 && <form action={expenseAction}><input type="hidden" name="id" value={e.id} /><SubmitButton name="op" value="take_out" className="text-xs text-slate-500 hover:underline">Take out</SubmitButton></form>}
                    </div>
                  </div>
                </li>
              );
            })}
            {!c.expenses.length && <li className="px-4 py-8 text-center text-sm text-slate-500">This claim has no expenses any more.</li>}
          </ul>
        </section>
        {show?.file && <aside className={`${card} h-fit lg:sticky lg:top-4`}><p className="mb-2 text-sm font-medium text-slate-900">{describe(show)}</p><Receipt id={show.id} mime={show.file.mime} fileName={show.file.fileName} size={show.file.size} tall /></aside>}
      </div>

      {tasks.length > 0 && !draft && <ApprovalStepper tasks={tasks} names={names} waitingFor={waiting?.users.map((u) => u.name)} />}

      {mine && draft && (
        <div className="flex flex-wrap gap-2">
          {c.expenses.length > 0 && c.expenses.every((e) => canSend(checks!.get(e.id))) && <form action={sendExpenses}><input type="hidden" name="claimId" value={id} /><SubmitButton className={primary}>Send again for approval</SubmitButton></form>}
          <form action={claimAction}>{hidden}<SubmitButton name="op" value="delete" className="rounded-lg px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Delete this claim, keep the expenses</SubmitButton></form>
        </div>
      )}
      {mine && c.status === "IN_APPROVAL" && (
        <form action={claimAction} className="flex flex-wrap gap-2">{hidden}<SubmitButton name="op" value="take_back" className={secondary}>Take back to change it</SubmitButton><SubmitButton name="op" value="remind" className={secondary}>Remind the approver</SubmitButton></form>
      )}
      {books && <form className={`${card} flex flex-wrap items-center gap-4 text-sm`}><h2 className="font-semibold text-slate-900">Your accounts</h2><BooksCell id={id} x={books} from="page" action={claimBooksAction} /></form>}
      {finance && c.status === "APPROVED" && (
        <section className={`${card} grid gap-5 text-sm md:grid-cols-2`}>
          <form action={payAction} className="space-y-2">
            <input type="hidden" name="ids" value={id} /><input type="hidden" name="back" value="claim" />
            <h2 className="font-semibold text-slate-900">Payment</h2>
            <label className="block text-slate-700">Paid on<DateInput name="paidOn" required defaultValue={today().toISOString().slice(0, 10)} className={field} /></label>
            <SubmitButton className={primary}>{`Mark ${money(pay)} as paid`}</SubmitButton>
          </form>
          {!mine && !c.exportedAt && (
            <form action={claimAction} className="space-y-2">{hidden}
              <h2 className="font-semibold text-slate-900">Something wrong?</h2>
              <label className="block text-slate-700">What has to be corrected<input name="comment" required maxLength={500} className={field} /></label>
              <SubmitButton name="op" value="finance_back" className={secondary}>Send back to the employee</SubmitButton>
            </form>
          )}
        </section>
      )}
      {finance && c.status === "PAID" && c.paidOn && <form action={claimAction}>{hidden}<SubmitButton name="op" value="undo_paid" className="text-sm text-slate-500 hover:underline">Marked as paid by mistake? Undo the payment</SubmitButton></form>}
      {access.viewAll && c.exportedAt && <p className="text-xs text-slate-500">Exported for the accounts on {fullDate(c.exportedAt)}.</p>}
    </div>
  );
}
