import Link from "next/link";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { canSend, checkExpenses, countText, describe, EXPENSE_INCLUDE, requireExpenses, stuckReading, toPay } from "@/lib/expenses";
import { fullDate, longDate, PAID_WITH, paymentPlan, plural, policyText, sum } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { startReading } from "@/lib/receipt-ai";
import { card, ExpenseHeader, Notice, primary, secondary, Status, Tile } from "./ui";
import { UnsentList, type UnsentRow } from "./unsent-list";
import { Upload } from "./upload";

export default async function MyExpensesPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; all?: string }> }) {
  const sp = await searchParams;
  const { user, access, company, settings } = await requireExpenses();
  const currency = company.currencyCode, year = today().getUTCFullYear();
  const [rows, claims, trips, ai] = await Promise.all([
    db.expense.findMany({ where: { userId: user.id, companyId: access.companyId, claimId: null }, include: EXPENSE_INCLUDE, orderBy: [{ createdAt: "desc" }] }),
    db.expenseClaim.findMany({ where: { userId: user.id, companyId: access.companyId }, include: { _count: { select: { expenses: true } } }, orderBy: { createdAt: "desc" } }),
    db.expenseTrip.findMany({ where: { userId: user.id, companyId: access.companyId }, orderBy: { startsOn: "desc" }, take: 6 }),
    startReading(access.companyId),
  ]);
  const checks = await checkExpenses(rows, settings, currency);
  const list: UnsentRow[] = rows.map((r) => {
    const c = checks.get(r.id)!, reading = r.reading === "READING" && !stuckReading(r);
    return {
      id: r.id, title: describe(r), type: r.type?.name ?? "", date: r.spentOn ? fullDate(r.spentOn) : "", paidWith: r.type?.isDistance ? `${Number(r.distance)} ${r.distanceUnit === "mile" ? "miles" : "km"}` : PAID_WITH.find((p) => p.key === r.paidWith)!.short,
      trip: r.trip?.title ?? null, amount: r.amount === null ? "" : formatMoney(r.amount, r.currencyCode), converted: c.total !== null && (r.currencyCode !== currency || Number(r.privateAmount) > 0) ? `${formatMoney(c.total, currency)}${Number(r.privateAmount) ? " without private part" : ""}` : null,
      value: c.total ?? 0, own: r.paidWith === "OWN" ? c.total ?? 0 : 0, ready: canSend(c), reading, receipt: !!r.file || !!r.type?.isDistance, problems: c.problems,
    };
  });
  const money = (v: number) => formatMoney(v, currency);
  const waiting = claims.filter((c) => c.status === "IN_APPROVAL"), approved = claims.filter((c) => c.status === "APPROVED"), paid = claims.filter((c) => c.status === "PAID" && c.paidOn?.getUTCFullYear() === year);
  const next = approved.map((c) => c.dueOn).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  const back = claims.filter((c) => c.status === "DRAFT" && c.comment);
  const shown = sp.all ? claims : claims.slice(0, 10);

  return (
    <div className="max-w-5xl space-y-5">
      <ExpenseHeader access={access} active="mine" intro="Add your receipts, send them, and see when you get your money.">
        <Link href="/expenses/new" className={secondary}>+ Add expense</Link>
        <Link href="/expenses/new?kind=car" className={secondary}>+ Own car</Link>
        <Link href="/expenses/trips/new" className={secondary}>Plan a trip</Link>
      </ExpenseHeader>
      <Notice msg={sp.msg} error={sp.error} />
      {back.map((c) => (
        <p key={c.id} role="status" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800"><Link href={`/expenses/claims/${c.id}`} className="font-semibold underline">{c.number}</Link> was sent back to you: “{c.comment}”. Please correct it and send it again.</p>
      ))}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Not sent yet" value={money(sum(list.map((r) => r.value)))} note={countText(rows.length)} />
        <Tile label="Waiting for approval" value={money(sum(waiting.map((c) => Number(c.total))))} note={plural(waiting.length, "claim")} />
        <Tile label="Approved, to be paid" value={money(sum(approved.map(toPay)))} note={next ? `Next payment on ${longDate(next)}` : "Nothing to be paid"} />
        <Tile label={`Paid back in ${year}`} value={money(sum(paid.map(toPay)))} note={plural(paid.length, "claim")} />
      </div>
      <Upload reading={list.some((r) => r.reading)} ai={ai} />
      {list.length > 0 && <UnsentList key={list.map((r) => r.id).join()} rows={list} currency={currency} policy={policyText(settings)} />}

      <section className={card}>
        <h2 className="font-semibold text-slate-900">My claims</h2>
        {!claims.length && <p className="mt-2 text-sm text-slate-500">You have not sent any expenses yet. {policyText(settings)}</p>}
        <ul className="mt-2 divide-y divide-slate-100">
          {shown.map((c) => (
            <li key={c.id}>
              <Link href={`/expenses/claims/${c.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm hover:bg-slate-50">
                <span className="min-w-0 flex-1 basis-48"><span className="block truncate font-medium text-blue-700">{c.title}</span><span className="block text-xs text-slate-500">{c.number} · {countText(c._count.expenses)}{c.submittedAt ? ` · sent ${fullDate(c.submittedAt)}` : ""}</span></span>
                <Status status={c.status} sentBack={c.status === "DRAFT" && !!c.comment} nothingToPay={c.status === "PAID" && !c.paidOn} />
                <span className="w-56 text-slate-600">{gets(c, settings)}</span>
                <span className="ml-auto w-28 text-right font-semibold tabular-nums text-slate-900">{formatMoney(c.total, c.currencyCode)}</span>
              </Link>
            </li>
          ))}
        </ul>
        {claims.length > shown.length && <Link href="/expenses?all=1" className="mt-2 inline-block text-sm text-blue-700 hover:underline">Show all {claims.length} claims</Link>}
      </section>

      {trips.length > 0 && (
        <section className={card}>
          <h2 className="font-semibold text-slate-900">My trips</h2>
          <ul className="mt-2 divide-y divide-slate-100">
            {trips.map((t) => (
              <li key={t.id}>
                <Link href={`/expenses/trips/${t.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm hover:bg-slate-50">
                  <span className="min-w-0 flex-1 basis-48"><span className="block truncate font-medium text-blue-700">{t.title}</span><span className="block text-xs text-slate-500">{t.number} · {fullDate(t.startsOn)} to {fullDate(t.endsOn)}</span></span>
                  <Status status={t.status} trip sentBack={t.status === "DRAFT" && !!t.comment} />
                  <span className="w-40 text-right tabular-nums text-slate-900">{formatMoney(t.estimate, t.currencyCode)} planned</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!list.length && !claims.length && !ai && <p className="text-sm text-slate-500">No receipt at hand? <Link href="/expenses/new" className={`${primary} ml-1`}>Type an expense</Link></p>}
    </div>
  );
}

type Claim = { status: string; payable: unknown; advance: unknown; currencyCode: string; dueOn: Date | null; paidOn: Date | null };
// The answer to "when do I get my money?" in one short line.
function gets(c: Claim, settings: Parameters<typeof paymentPlan>[0]) {
  const amount = formatMoney(toPay(c), c.currencyCode);
  if (c.status === "PAID") return c.paidOn ? `${amount} paid on ${longDate(c.paidOn)}` : "";
  if (c.status === "APPROVED") return c.dueOn ? `You get ${amount} on ${longDate(c.dueOn)}` : "";
  if (c.status !== "IN_APPROVAL" || toPay(c) <= 0) return "";
  const p = paymentPlan(settings, today());
  return `${amount} on ${longDate(p.pay)}${p.by ? ` if approved by ${longDate(p.by)}` : " if approved today"}`;
}
