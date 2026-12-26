import { shownLink } from "@/lib/books-sync";
import { claimState } from "@/lib/claims-sync";
import { db } from "@/lib/db";
import { formatMoment, today } from "@/lib/dates";
import { requireExpenses, toPay } from "@/lib/expenses";
import { policyText } from "@/lib/expense-rules";
import { ExpenseHeader, Notice } from "../ui";
import { PayList, type PayRow } from "./pay-list";

export default async function PayPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const sp = await searchParams;
  const { access, company, settings } = await requireExpenses("finance");
  const user = { select: { name: true, employeeNumber: true } };
  const books = { select: { booksId: true, paidWith: true } };
  const [claims, trips, link, stuck] = await Promise.all([
    db.expenseClaim.findMany({ where: { companyId: access.companyId, status: "APPROVED" }, include: { user, expenses: books }, orderBy: [{ dueOn: "asc" }, { number: "asc" }] }),
    db.expenseTrip.findMany({ where: { companyId: access.companyId, status: "APPROVED", advanceAsked: { gt: 0 }, advancePaidOn: null }, include: { user }, orderBy: { startsOn: "asc" } }),
    shownLink(access.companyId),
    // Nothing to pay back, but something of it did not reach the accounting program.
    db.expenseClaim.findMany({ where: { companyId: access.companyId, status: "PAID", booksError: { not: null } }, include: { user, expenses: books }, orderBy: { number: "asc" }, take: 50 }),
  ]);
  const sending = link && !!settings.booksFrom;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  // Advances are due before the trip starts, so they come first.
  const rows: PayRow[] = [
    ...trips.map((t) => ({ kind: "trips" as const, id: t.id, number: t.number, title: `Money in advance: ${t.title}`, person: t.user.name, employeeNumber: t.user.employeeNumber, due: iso(t.startsOn), amount: Number(t.advanceAsked), exported: false, books: null })),
    ...claims.map((c) => ({ kind: "ids" as const, id: c.id, number: c.number, title: c.title, person: c.user.name, employeeNumber: c.user.employeeNumber, due: iso(c.dueOn!), amount: toPay(c), exported: !!c.exportedAt, books: link && claimState(link, settings, c) })),
  ];
  return (
    <div className="max-w-5xl space-y-5">
      <ExpenseHeader access={access} active="pay" intro="Approved claims and money in advance. Pay them in your bank, then mark them as paid here." />
      <Notice msg={sp.msg} error={sp.error} />
      <p className="text-sm text-slate-600">{policyText(settings)}</p>
      <PayList key={rows.map((r) => `${r.id}${r.books?.state ?? ""}`).join()} rows={rows} currency={company.currencyCode} today={iso(today())}
        stuck={link ? stuck.map((c) => ({ id: c.id, number: c.number, title: c.title, person: c.user.name, books: claimState(link, settings, c) })) : []}
        books={link && (sending || rows.some((r) => r.books)) ? { program: link.program, sending: !!sending, readPaid: settings.booksReadPaid, looked: link.lookedAt ? formatMoment(link.lookedAt) : null, broken: link.broken } : null} />
    </div>
  );
}
