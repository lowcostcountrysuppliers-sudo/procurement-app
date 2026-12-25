import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canShop } from "@/lib/catalog";
import { isoDate, today } from "@/lib/dates";
import { AskForm } from "./ask-form";

export default async function AskPage() {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  return (
    <div className="max-w-2xl space-y-5">
      <Link href="/catalog/shop" className="text-sm text-blue-700 hover:underline">← Back to the shop</Link>
      <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Ask the buyer</h1><p className="text-sm text-slate-600">For something that is not in the shop. The buyer looks for it at an approved supplier and answers you here and by email. Nothing is ordered yet.</p></div>
      <AskForm today={isoDate(today())} />
    </div>
  );
}
