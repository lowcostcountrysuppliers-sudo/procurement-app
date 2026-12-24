import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { ApprovalStepper } from "@/components/approval-stepper";
import { SubmitButton } from "@/components/submit-button";
import { activeDeciders, activeStep, canDecide, latestRound, otherDeciders } from "@/lib/approvals";
import { canSeeDoc, checkExpenses, describe, EXPENSE_INCLUDE, openAdvances, requireExpenses } from "@/lib/expenses";
import { fullDate, PAID_WITH, sum } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { startReading } from "@/lib/receipt-ai";
import { saveTrip, tripAction } from "../../actions";
import { card, field, Notice, secondary, Status, Tile } from "../../ui";
import { Upload } from "../../upload";
import { TripForm } from "../trip-form";

type Estimate = { typeId: string; note: string; amount: number };
export default async function TripPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const { id } = await params, sp = await searchParams;
  const { user, access, company, settings: s } = await requireExpenses();
  const t = await db.expenseTrip.findFirst({ where: { id, tenantId: user.tenantId }, include: { user: true, department: true } });
  if (!t || !(await canSeeDoc(user, access, "EXPENSE_TRIP", t))) redirect("/expenses");
  const mine = t.userId === user.id, draft = t.status === "DRAFT";
  const [types, rows, tasks, waiting, advances, ai] = await Promise.all([
    db.expenseType.findMany({ where: { companyId: t.companyId }, orderBy: { sortOrder: "asc" } }),
    // Other people see only what was sent.
    db.expense.findMany({ where: { tripId: id, ...(mine ? {} : { claim: { status: { not: "DRAFT" } } }) }, include: { ...EXPENSE_INCLUDE, claim: { select: { id: true, number: true, status: true } } }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }] }),
    latestRound("EXPENSE_TRIP", id), t.status === "IN_APPROVAL" ? activeDeciders("EXPENSE_TRIP", id, t.userId) : null, openAdvances([id]), startReading(access.companyId),
  ]);
  const checks = await checkExpenses(rows.filter((r) => !r.claim || r.claim.status === "DRAFT"), s, company.currencyCode);
  const money = (v: unknown) => formatMoney(v, t.currencyCode), cost = (r: (typeof rows)[number]) => (r.claim && r.claim.status !== "DRAFT" ? Number(r.companyAmount) : checks.get(r.id)?.total ?? 0);
  const real = rows.filter((r) => r.claim?.status !== "REJECTED"), total = sum(real.map(cost)), planned = Number(t.estimate), diff = sum([total, -planned]);
  const estimates = (Array.isArray(t.estimates) ? t.estimates : []) as Estimate[];
  const byType = types.map((x) => ({ name: x.name, note: estimates.filter((e) => e.typeId === x.id).map((e) => e.note).filter(Boolean).join(", "), planned: sum(estimates.filter((e) => e.typeId === x.id).map((e) => e.amount)), real: sum(real.filter((r) => r.typeId === x.id).map(cost)) })).filter((x) => x.planned || x.real);
  const task = t.status === "IN_APPROVAL" ? activeStep(tasks).find((x) => canDecide(user, x)) : undefined, decides = !!task && (!mine || (await otherDeciders(task, user.id)) === 0);
  const names = Object.fromEntries((await db.user.findMany({ where: { id: { in: tasks.map((x) => x.decidedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const asked = Number(t.advanceAsked), open = advances[0]?.open ?? 0;
  const hidden = <input type="hidden" name="id" value={id} />;

  return (
    <div className="max-w-5xl space-y-5">
      <Link href={mine ? "/expenses" : access.viewAll && !decides ? "/expenses/claims" : "/approvals"} className="text-sm text-blue-700 hover:underline">← {mine ? "My expenses" : access.viewAll && !decides ? "All claims" : "Approvals"}</Link>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{t.title}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">{t.number} · {t.user.name} · {fullDate(t.startsOn)} to {fullDate(t.endsOn)} <Status status={t.status} trip sentBack={draft && !!t.comment} /></p>
      </div>
      <Notice msg={sp.msg} error={sp.error} />
      {(draft || t.status === "REJECTED") && t.comment && <p role="status" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{draft ? "Sent back" : "Rejected"}: “{t.comment}”</p>}

      {decides && (
        <form action={tripAction} className="rounded-2xl border border-blue-300 bg-blue-50 p-5 text-sm">
          {hidden}
          <h2 className="font-semibold text-slate-900">Your decision</h2>
          <p className="mt-1 text-slate-700">Planned costs {money(planned)}{asked > 0 ? `, money in advance ${money(asked)}` : ""}.</p>
          <label className="mt-2 block text-slate-700">Comment (needed to send back or reject)<textarea name="comment" rows={2} maxLength={500} className={field} /></label>
          <div className="mt-3 flex flex-wrap gap-2">
            <SubmitButton name="op" value="approve" className="rounded-lg bg-green-700 px-4 py-2 font-semibold text-white hover:bg-green-800">Approve the trip</SubmitButton>
            <SubmitButton name="op" value="send_back" className={secondary}>Send back to correct</SubmitButton>
            <SubmitButton name="op" value="reject" className="rounded-lg px-4 py-2 font-semibold text-red-700 hover:bg-red-100">Reject</SubmitButton>
          </div>
        </form>
      )}

      {mine && draft ? (
        <TripForm action={saveTrip} types={types.filter((x) => x.isActive || estimates.some((e) => e.typeId === x.id))} currency={t.currencyCode} approvalAbove={s.tripApproval ? Number(s.tripApprovalAbove) : null} advanceMax={s.advances ? Number(s.advanceMax) : null}
          value={{ id, title: t.title, startsOn: t.startsOn.toISOString().slice(0, 10), endsOn: t.endsOn.toISOString().slice(0, 10), advanceAsked: asked ? String(asked) : "", estimates: estimates.map((e) => ({ ...e, amount: String(e.amount) })) }} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile label="Planned" value={money(planned)} note="What you expected" />
            <Tile label="Real cost so far" value={money(total)} note={!real.length ? "No receipts yet" : diff > 0 ? `${money(diff)} more than planned` : diff < 0 ? `${money(-diff)} left of the plan` : "Exactly as planned"} />
            {asked > 0 ? <Tile label="Money in advance" value={money(asked)} note={t.advancePaidOn ? (open > 0 ? `Paid ${fullDate(t.advancePaidOn)}, ${money(open)} still open` : `Paid ${fullDate(t.advancePaidOn)}, settled`) : t.status === "APPROVED" ? "Approved, not paid yet" : "Not paid"} />
              : <Tile label="To pay back to the employee" value={money(sum(real.filter((r) => r.paidWith === "OWN").map(cost)))} note="Paid with own money" />}
          </div>
          <section className={card}>
            <h2 className="font-semibold text-slate-900">Plan and real cost</h2>
            <table className="mt-2 w-full text-left text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="py-1.5 font-medium">Type</th><th className="py-1.5 text-right font-medium">Planned</th><th className="py-1.5 text-right font-medium">Real</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{byType.map((x) => <tr key={x.name}><td className="py-2">{x.name}{x.note && <span className="text-xs text-slate-500"> · {x.note}</span>}</td><td className="py-2 text-right tabular-nums">{x.planned ? money(x.planned) : "–"}</td><td className={`py-2 text-right tabular-nums ${x.real > x.planned ? "font-semibold text-amber-800" : ""}`}>{x.real ? money(x.real) : "–"}</td></tr>)}</tbody>
            </table>
          </section>
        </>
      )}

      {mine && !draft && !["CANCELLED", "REJECTED"].includes(t.status) && <Upload tripId={id} reading={rows.some((r) => r.reading === "READING")} ai={ai} />}
      {!draft && (
        <section className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">Expenses of this trip</h2>{mine && t.status !== "CANCELLED" && t.status !== "REJECTED" && <span className="flex gap-3 text-sm"><Link href={`/expenses/new?trip=${id}`} className="text-blue-700 hover:underline">+ Add expense</Link><Link href={`/expenses/new?kind=car&trip=${id}`} className="text-blue-700 hover:underline">+ Own car</Link></span>}</div>
          {!rows.length && <p className="mt-2 text-sm text-slate-500">{mine ? "None yet. Add your receipts here, also a flight or hotel that the company paid." : "Nothing was sent yet."}</p>}
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <Link href={r.claim && !(mine && r.claim.status === "DRAFT") ? `/expenses/claims/${r.claim.id}?show=${r.id}` : `/expenses/${r.id}`} className="min-w-0 flex-1 basis-48"><span className="block truncate font-medium text-blue-700">{describe(r)}</span><span className="block text-xs text-slate-500">{[r.type?.name, r.spentOn && fullDate(r.spentOn), PAID_WITH.find((p) => p.key === r.paidWith)!.short].filter(Boolean).join(" · ")}</span></Link>
                {r.claim ? <Status status={r.claim.status} /> : <Status status="DRAFT" />}
                <span className="ml-auto w-28 text-right tabular-nums">{money(cost(r))}</span>
              </li>
            ))}
          </ul>
          {mine && rows.some((r) => !r.claim) && <p className="mt-2 text-sm text-slate-600">Send them on <Link href="/expenses" className="text-blue-700 underline">My expenses</Link> when you are back.</p>}
        </section>
      )}

      {tasks.length > 0 && !draft && <ApprovalStepper tasks={tasks} names={names} waitingFor={waiting?.users.map((u) => u.name)} />}
      {access.finance && access.companyId === t.companyId && open > 0 && (
        <form action={tripAction} className={`${card} flex flex-wrap items-end gap-3 text-sm`}>{hidden}<label className="text-slate-700">The employee gave money back<input name="amount" inputMode="decimal" required defaultValue={open} className={`${field} w-36`} /></label><SubmitButton name="op" value="returned" className={secondary}>Record it</SubmitButton></form>
      )}
      {mine && ["DRAFT", "IN_APPROVAL", "APPROVED"].includes(t.status) && (
        <form action={tripAction} className="flex flex-wrap gap-2">{hidden}
          {!draft && !t.advancePaidOn && <SubmitButton name="op" value="change" className={secondary}>Change the plan</SubmitButton>}
          {!rows.length && <SubmitButton name="op" value="cancel" className="rounded-lg px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Cancel this trip</SubmitButton>}
        </form>
      )}
    </div>
  );
}
