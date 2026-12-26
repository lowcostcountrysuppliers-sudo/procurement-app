import { shownLink } from "@/lib/books-sync";
import { db } from "@/lib/db";
import { SubmitButton } from "@/components/submit-button";
import { requireExpenses } from "@/lib/expenses";
import { LIMIT_PER } from "@/lib/expense-rules";
import { receiptReader } from "@/lib/receipt-ai";
import { saveSettings, saveType } from "../actions";
import { card, ExpenseHeader, Notice } from "../ui";
import { BooksSettings } from "./books-settings";
import { SettingsForm } from "./settings-form";

export default async function ExpenseSettingsPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  const sp = await searchParams;
  const { user, access, company, settings: s } = await requireExpenses("finance");
  const [types, accounts, categories, link] = await Promise.all([
    db.expenseType.findMany({ where: { companyId: access.companyId }, orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }] }),
    db.glAccount.findMany({ where: { companyId: access.companyId, isActive: true }, orderBy: { code: "asc" } }),
    db.category.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { code: "asc" } }),
    shownLink(access.companyId),
  ]);
  const cell = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
  const n = (v: unknown) => String(Number(v));
  const row = (t: (typeof types)[number] | null) => (
    <form key={t ? t.id : `new${types.length}`} action={saveType} className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-2.5 text-sm last:border-0">
      {t && <input type="hidden" name="id" value={t.id} />}
      <input name="name" required maxLength={60} defaultValue={t?.name} placeholder="New type, e.g. Phone" aria-label="Type" className={`${cell} w-44 font-medium`} />
      {t?.isDistance ? <span className="w-60 text-slate-500">Distance × your rate</span> : (
        <span className="flex w-60 items-center gap-1.5">
          <input name="limitAmount" inputMode="decimal" defaultValue={t?.limitAmount == null ? "" : n(t.limitAmount)} placeholder="No limit" aria-label={`Limit in ${company.currencyCode}`} className={`${cell} w-24 tabular-nums`} />
          <select name="limitPer" defaultValue={t?.limitPer ?? "EXPENSE"} aria-label="Limit counts" className={cell}>{LIMIT_PER.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}</select>
        </span>
      )}
      {accounts.length > 0 && <select name="glAccountId" defaultValue={t?.glAccountId ?? ""} aria-label="GL account" className={`${cell} w-40`}><option value="">No GL account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select>}
      {categories.length > 0 && <select name="categoryId" defaultValue={t?.categoryId ?? ""} aria-label="Category for Spend analysis" className={`${cell} w-40`}><option value="">No category</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>}
      {!t?.isDistance && <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="needsGuests" defaultChecked={t?.needsGuests} />Ask for guests</label>}
      {t && <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={t.isActive} />In use</label>}
      <SubmitButton className="ml-auto rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">{t ? "Save" : "Add type"}</SubmitButton>
    </form>
  );
  return (
    <div className="max-w-5xl space-y-5">
      <ExpenseHeader access={access} active="settings" intro="The rules for expenses. Only Finance sees and changes this page." />
      <Notice msg={sp.msg} error={sp.error} />
      <SettingsForm key={JSON.stringify(s)} action={saveSettings} currency={company.currencyCode} aiReady={receiptReader()} value={{
        ...s, distanceRate: n(s.distanceRate), receiptFrom: n(s.receiptFrom), noApprovalUpTo: n(s.noApprovalUpTo), tripApprovalAbove: n(s.tripApprovalAbove), advanceMax: n(s.advanceMax),
      }} />
      <section className={card}>
        <h2 className="font-semibold text-slate-900">Types and limits</h2>
        <p className="mt-1 text-sm text-slate-600">Limits are in {company.currencyCode}. The account goes into the export for your books{accounts.length ? "" : ". There are no GL accounts yet: your company admin adds them under Settings"}. Employees see only the types that are in use.</p>
        <div className="mt-3">{types.map(row)}{row(null)}</div>
      </section>
      {link && <BooksSettings key={`${s.booksFrom?.getTime()}${s.booksReadPaid}${s.booksCards}${s.booksCardAccount}${s.booksAdvanceAccount}${link.listsAt?.getTime()}`} link={link} s={s} />}
      <p className="text-sm text-slate-500">Who approves which amount, and the own manager of each person, are set by your company admin under Settings.</p>
    </div>
  );
}
