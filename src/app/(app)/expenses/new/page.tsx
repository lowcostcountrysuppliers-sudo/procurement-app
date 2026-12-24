import Link from "next/link";
import { requireExpenses } from "@/lib/expenses";
import { policyText } from "@/lib/expense-rules";
import { saveExpense } from "../actions";
import { ExpenseForm } from "../expense-form";
import { emptyValue, formChoices } from "../form-data";

export default async function NewExpensePage({ searchParams }: { searchParams: Promise<{ kind?: string; trip?: string }> }) {
  const sp = await searchParams;
  const { user, access, company, settings } = await requireExpenses();
  const choices = await formChoices(user.id, access.companyId, settings);
  const car = sp.kind === "car" ? choices.types.find((t) => t.car) : undefined;
  const tripId = choices.trips.some((t) => t.value === sp.trip) ? sp.trip : "";
  return (
    <div className="max-w-2xl space-y-4">
      <Link href="/expenses" className="text-sm text-blue-700 hover:underline">← My expenses</Link>
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">{car ? "Trip with your own car" : "Add an expense"}</h1>
      <p className="text-sm text-slate-600">{car ? "You need no receipt. We multiply the distance by your company's rate." : `Type it from the receipt. ${policyText(settings)}`}</p>
      <ExpenseForm action={saveExpense} value={emptyValue(company.currencyCode, { typeId: car?.id ?? "", tripId })} currency={company.currencyCode} hasReceipt={false} hasNext={false} {...choices} />
    </div>
  );
}
