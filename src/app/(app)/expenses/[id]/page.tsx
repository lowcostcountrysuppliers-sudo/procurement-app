import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { SubmitButton } from "@/components/submit-button";
import { canSend, checkExpenses, EXPENSE_INCLUDE, requireExpenses, stuckReading } from "@/lib/expenses";
import { startReading } from "@/lib/receipt-ai";
import { expenseAction, saveExpense } from "../actions";
import { ExpenseForm } from "../expense-form";
import { formChoices, toValue } from "../form-data";
import { card, Notice, Problems, Receipt } from "../ui";
import { Upload } from "../upload";

export default async function ExpensePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const { id } = await params, sp = await searchParams;
  const { user, access, company, settings } = await requireExpenses();
  const e = await db.expense.findFirst({ where: { id, userId: user.id, companyId: access.companyId }, include: { ...EXPENSE_INCLUDE, claim: { select: { id: true, status: true, number: true } } } });
  if (!e) redirect("/expenses");
  if (e.claim && e.claim.status !== "DRAFT") redirect(`/expenses/claims/${e.claim.id}?show=${id}`);
  const others = await db.expense.findMany({ where: { userId: user.id, companyId: access.companyId, claimId: null, id: { not: id } }, include: EXPENSE_INCLUDE });
  const [choices, checks, ai] = await Promise.all([formChoices(user.id, access.companyId, settings, e), checkExpenses([e, ...others], settings, company.currencyCode), startReading(access.companyId)]);
  const reading = e.reading === "READING" && !stuckReading(e), left = e.claim ? 0 : others.filter((o) => o.reading !== "READING" && !canSend(checks.get(o.id))).length;
  const back = e.claim ? { href: `/expenses/claims/${e.claim.id}`, label: e.claim.number } : { href: "/expenses", label: "My expenses" };
  const small = "rounded-md px-3 py-1.5 text-sm";
  return (
    <div className="max-w-6xl space-y-4">
      <Link href={back.href} className="text-sm text-blue-700 hover:underline">← {back.label}</Link>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{e.merchant ?? (e.type?.isDistance ? "Trip with your own car" : "New receipt")}</h1>
        {left > 0 && <span className="text-sm text-slate-500">{left} more to check</span>}
      </div>
      <Notice msg={sp.msg} error={sp.error} />
      {reading ? (
        <div className={card}><p className="mb-3 animate-pulse text-sm text-blue-800">Reading the receipt. This takes a few seconds…</p><Upload reading ai={ai} />{e.file && <div className="mt-4 max-w-md"><Receipt id={id} mime={e.file.mime} fileName={e.file.fileName} size={e.file.size} /></div>}</div>
      ) : (
        <>
          <div><Problems list={checks.get(id)!.problems} /></div>
          {(e.reading === "FAILED" || e.reading === "READING") && <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">We could not read this receipt. Please type it from the picture.</p>}
          {e.reading === "DONE" && <p className="text-sm text-slate-600">We filled this in from your receipt. Please compare it with the picture. Yellow means we are not sure.</p>}
          <div className={`grid gap-5 ${e.file ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]" : "max-w-2xl"}`}>
            <ExpenseForm key={e.updatedAt.toISOString()} action={saveExpense} value={toValue(e)} currency={company.currencyCode} hasReceipt={!!e.file} hasNext={left > 0} {...choices} />
            {e.file && <aside className={`${card} h-fit lg:sticky lg:top-4 ${"order-first lg:order-none"}`}><Receipt id={id} mime={e.file.mime} fileName={e.file.fileName} size={e.file.size} tall /></aside>}
          </div>
          <form action={expenseAction} className="flex flex-wrap gap-2">
            <input type="hidden" name="id" value={id} />
            {e.file && ai && !e.claim && <SubmitButton name="op" value="read_again" className={`${small} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>Read the receipt again</SubmitButton>}
            {e.file && <SubmitButton name="op" value="turn" className={`${small} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>Turn the picture</SubmitButton>}
            {e.file && <SubmitButton name="op" value="remove_receipt" className={`${small} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>Change the receipt</SubmitButton>}
            {e.claim && <SubmitButton name="op" value="take_out" className={`${small} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>Take out of {e.claim.number}</SubmitButton>}
            <SubmitButton name="op" value="delete" className={`${small} text-red-700 hover:bg-red-50`}>Delete this expense</SubmitButton>
          </form>
        </>
      )}
    </div>
  );
}
