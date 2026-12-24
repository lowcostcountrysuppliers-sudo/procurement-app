import Link from "next/link";
import { db } from "@/lib/db";
import { requireExpenses } from "@/lib/expenses";
import { saveTrip } from "../../actions";
import { TripForm } from "../trip-form";

export default async function NewTripPage() {
  const { access, company, settings: s } = await requireExpenses();
  const types = await db.expenseType.findMany({ where: { companyId: access.companyId, isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } });
  return (
    <div className="max-w-2xl space-y-4">
      <Link href="/expenses" className="text-sm text-blue-700 hover:underline">← My expenses</Link>
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Plan a trip</h1>
      <p className="text-sm text-slate-600">Write down what you expect to spend. Later you see on one page what the trip really cost.</p>
      <TripForm action={saveTrip} types={types} currency={company.currencyCode} approvalAbove={s.tripApproval ? Number(s.tripApprovalAbove) : null} advanceMax={s.advances ? Number(s.advanceMax) : null}
        value={{ title: "", startsOn: "", endsOn: "", advanceAsked: "", estimates: [{ typeId: "", note: "", amount: "" }] }} />
    </div>
  );
}
