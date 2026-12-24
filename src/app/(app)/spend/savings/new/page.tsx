import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canManageSpend, filterQuery, loadSpend, spendCompanyIds, type SpendFilter } from "@/lib/spend";
import { findOpportunities, startedProjects } from "@/lib/opportunities";
import { spendCurrencyOf } from "@/lib/spend-parse";
import { SubmitButton } from "@/components/submit-button";
import { Notice, SpendHeader, card, money, price, primary } from "../../ui";
import { SavingFields } from "../fields";
import { NO_VALUES, savingChoices } from "../form";
import { saveSaving } from "../actions";

export default async function NewSavingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canManageSpend(user)) redirect("/spend/savings");
  const f: SpendFilter = await searchParams, choices = await savingChoices(user);
  const values = { ...NO_VALUES, ownerId: user.id, companyId: choices.companies[0]?.id ?? "", currencyCode: spendCurrencyOf(user.tenant.spendCurrency, user.memberships[0]?.company.currencyCode ?? "EUR") };
  let found = null;
  if (f.from) {
    // The numbers are calculated again here, so the address bar cannot change them.
    const s = await loadSpend(user, f.in), mine = (await startedProjects(user.tenantId, spendCompanyIds(user))).get(f.from);
    if (mine) redirect(mine.ownerId === user.id ? `/spend/savings/${mine.id}` : `/spend/opportunities?${new URLSearchParams({ error: `${mine.owner} already has a project for this opportunity.` })}`);
    const { r, list } = findOpportunities(user, s, f, { money: (v) => money(v, s.currency), price });
    found = list.find((o) => o.key === f.from) ?? null;
    if (found) {
      const d = found.draft, round = (n: number | undefined, digits: number) => (n === undefined ? "" : String(Number(n.toFixed(digits))));
      Object.assign(values, {
        title: d.title.slice(0, 120), type: d.type, supplierId: d.supplierId ?? "", categoryId: d.categoryId ?? "", itemNo: d.itemNo ?? "", currencyCode: d.currency, oldPrice: round(d.oldPrice, 4), newPrice: round(d.newPrice, 4), yearlyQty: round(d.qty, 4),
        expected: d.qty === undefined ? round(found.value, 0) : "", note: `From an opportunity: ${found.detail}. ${found.how}. Based on purchases in ${r.year}.`,
      });
    }
  }
  return (
    <div className="max-w-4xl space-y-5">
      <SpendHeader active="savings" manage intro={found ? "Check the numbers. You can change everything later." : "Write down what you want to save, and follow it until it is done."} filter={{ in: f.in }} />
      <Link href={f.from ? `/spend/opportunities${filterQuery(f)}` : "/spend/savings"} className="block w-fit text-sm text-blue-700 hover:underline">← {f.from ? "Opportunities" : "All savings"}</Link>
      <Notice error={f.error ?? (f.from && !found ? "This opportunity is no longer in your purchases. You can still add a saving yourself." : undefined)} />
      <form action={saveSaving} className={`${card} space-y-5`}>
        <h2 className="font-semibold text-slate-900">{found ? "Start a savings project" : "New saving"}</h2>
        {found && <><input type="hidden" name="sourceKey" value={found.key} /><input type="hidden" name="back" value={`${filterQuery(f) || "?"}&from=${encodeURIComponent(found.key)}`} /></>}
        <SavingFields values={values} {...choices} existing={false} />
        <SubmitButton className={primary}>{found ? "Start project" : "Save"}</SubmitButton>
      </form>
    </div>
  );
}
