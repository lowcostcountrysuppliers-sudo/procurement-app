import Link from "next/link";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { countText, requireExpenses, toPay } from "@/lib/expenses";
import { plural, sum } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { READ_FIELDS, readingQuality } from "@/lib/receipt-ai";
import { card, ExpenseHeader, Tile } from "../ui";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Bar = { label: string; value: number; note?: string };

export default async function ExpenseOverviewPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const sp = await searchParams;
  const { access, company } = await requireExpenses("viewAll");
  const now = today().getUTCFullYear(), year = Number(sp.year) >= 2000 && Number(sp.year) <= now ? Number(sp.year) : now;
  // Everything that was sent and not rejected, by the date on the receipt.
  const sent = { companyId: access.companyId, claim: { status: { in: ["IN_APPROVAL" as const, "APPROVED" as const, "PAID" as const] } } };
  const [rows, first, open] = await Promise.all([
    db.expense.findMany({
      where: { ...sent, spentOn: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
      select: { companyAmount: true, overLimit: true, spentOn: true, paidWith: true, userId: true, readValue: true, merchant: true, amount: true, currencyCode: true, typeId: true, vat: true, type: { select: { name: true } }, user: { select: { name: true } }, claim: { select: { department: { select: { name: true } }, currencyCode: true } } },
    }),
    db.expense.aggregate({ where: sent, _min: { spentOn: true } }),
    db.expenseClaim.findMany({ where: { companyId: access.companyId, status: { in: ["IN_APPROVAL", "APPROVED"] } }, select: { status: true, total: true, payable: true, advance: true } }),
  ]);
  const value = (list: typeof rows) => sum(list.map((r) => Number(r.companyAmount ?? 0)));
  const bars = (key: (r: (typeof rows)[number]) => string): Bar[] => [...Map.groupBy(rows, key)].map(([label, list]) => ({ label, value: value(list), note: countText(list.length) })).sort((a, b) => b.value - a.value);
  const total = value(rows), over = rows.filter((r) => Number(r.overLimit) > 0), waiting = open.filter((c) => c.status === "IN_APPROVAL"), pay = open.filter((c) => c.status === "APPROVED");
  const money = (v: number) => formatMoney(v, company.currencyCode), quality = readingQuality(rows);
  const from = Math.min(now, first._min.spentOn?.getUTCFullYear() ?? now), years = Array.from({ length: now - from + 1 }, (_, i) => now - i);
  const months = MONTHS.map((label, m) => ({ label, value: value(rows.filter((r) => r.spentOn!.getUTCMonth() === m)) }));
  const top = Math.max(1, ...months.map((m) => m.value));

  return (
    <div className="max-w-6xl space-y-5">
      <ExpenseHeader access={access} active="overview" intro="What your company spends on expenses, by the date on the receipt.">
        {years.length > 1 && years.map((y) => <Link key={y} href={`/expenses/overview?year=${y}`} aria-current={y === year ? "true" : undefined} className={`rounded-md px-3 py-1.5 text-sm ${y === year ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-200"}`}>{y}</Link>)}
      </ExpenseHeader>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label={`Expenses in ${year}`} value={money(total)} note={countText(rows.length)} />
        <Tile label="Waiting for approval now" value={money(sum(waiting.map((c) => Number(c.total))))} note={plural(waiting.length, "claim")} href="/expenses/claims?status=IN_APPROVAL" />
        <Tile label="Approved, to be paid now" value={money(sum(pay.map(toPay)))} note={plural(pay.length, "claim")} href="/expenses/claims?status=APPROVED" />
        <Tile label={`Over the limit in ${year}`} value={money(sum(over.map((r) => Number(r.overLimit))))} note={countText(over.length)} />
      </div>
      {!rows.length ? <p className={`${card} py-10 text-center text-sm text-slate-600`}>No expenses were sent for {year} yet.</p> : (
        <>
          <section className={card}>
            <h2 className="font-semibold text-slate-900">By month</h2>
            <ol className="mt-4 flex h-44 items-end gap-2">
              {months.map((m) => (
                <li key={m.label} className="flex h-full flex-1 flex-col justify-end text-center" title={`${m.label} ${year}: ${money(m.value)}`}>
                  <span className="block rounded-t bg-blue-600" style={{ height: `${(m.value / top) * 82}%` }} />
                  <span className="mt-1 block text-xs text-slate-500">{m.label}<span className="sr-only">: {money(m.value)}</span></span>
                </li>
              ))}
            </ol>
          </section>
          <div className="grid gap-5 lg:grid-cols-2">
            <BarList title="By type" rows={bars((r) => r.type?.name ?? "No type")} total={total} money={money} />
            <BarList title="By department" rows={bars((r) => r.claim?.department?.name ?? "No department")} total={total} money={money} />
            <BarList title="By person" rows={bars((r) => r.user.name)} total={total} money={money} />
            <BarList title="By way of payment" rows={bars((r) => ({ OWN: "Own money", CARD: "Company card", COMPANY: "Paid by the company" })[r.paidWith])} total={total} money={money} />
          </div>
        </>
      )}
      {quality.percent !== null && (
        <section className={card}>
          <h2 className="font-semibold text-slate-900">Reading of receipts</h2>
          <p className="mt-1 text-sm text-slate-600"><b className="text-slate-900">{quality.percent}%</b> of the fields needed no correction, on {plural(quality.receipts, "receipt")} in {year}.</p>
          <ul className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-6">{READ_FIELDS.map((f) => <li key={f.key} className="rounded-lg bg-slate-50 p-3"><span className="block text-xs text-slate-500">{f.label}</span><span className="font-semibold tabular-nums">{Math.round((quality.right[f.key] / quality.receipts) * 100)}%</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function BarList({ title, rows, total, money }: { title: string; rows: Bar[]; total: number; money: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className={card}>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      <ul className="mt-3 space-y-2.5 text-sm">
        {rows.slice(0, 12).map((r) => (
          <li key={r.label} title={r.note}>
            <span className="flex justify-between gap-3"><span className="truncate text-slate-700">{r.label}</span><span className="whitespace-nowrap tabular-nums text-slate-900">{money(r.value)} <span className="inline-block w-9 text-right text-xs text-slate-500">{total ? Math.round((r.value / total) * 100) : 0}%</span></span></span>
            <span className="mt-1 block h-2 rounded bg-slate-100"><span className="block h-2 rounded bg-blue-600" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          </li>
        ))}
      </ul>
      {rows.length > 12 && <p className="mt-2 text-xs text-slate-500">and {rows.length - 12} more. Download all claims as Excel for the full list.</p>}
    </section>
  );
}
