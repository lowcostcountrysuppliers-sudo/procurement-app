import { SubmitButton } from "@/components/submit-button";
import type { Link } from "@/lib/books-sync";
import { db } from "@/lib/db";
import type { ExpenseSettings } from "@/generated/prisma/client";
import { qbListsOf } from "@/lib/quickbooks";
import { qbAccountFor } from "@/lib/quickbooks-sync";
import { listsOf } from "@/lib/xero";
import { accountFor } from "@/lib/xero-sync";
import { saveBooks } from "../actions";
import { card, primary } from "../ui";

const field = "mt-1 block w-full max-w-md rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const pill = "whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium";

// Expenses in Xero or QuickBooks. The company admin connects the program; Finance decides here what happens with expenses.
export async function BooksSettings({ link, s }: { link: Link; s: ExpenseSettings }) {
  const { companyId } = s, name = link.program, isXero = name === "Xero";
  const [xero, qb, types] = await Promise.all([
    isXero ? db.xeroLink.findUnique({ where: { companyId } }) : null, isXero ? null : db.quickbooksLink.findUnique({ where: { companyId } }),
    db.expenseType.findMany({ where: { companyId, isActive: true }, include: { glAccount: true }, orderBy: { sortOrder: "asc" } }),
  ]);
  const banks = (xero ? listsOf(xero).banks : qb ? qbListsOf(qb).banks : null) ?? [];
  const accounts = (xero ? (listsOf(xero).accounts ?? []).map((a) => ({ id: a.code, label: `${a.code} ${a.name}`, kind: a.kind })) : qb ? (qbListsOf(qb).accounts ?? []).map((a) => ({ id: a.id, label: `${a.number ? `${a.number} ` : ""}${a.name}`, kind: a.kind })) : []).filter((a) => a.kind.toUpperCase() !== "EXPENSE");
  const there = (gl: { id: string; code: string; name: string }) => (xero ? accountFor(xero, gl) : qb ? qbAccountFor(qb, gl) : null)?.name;
  const tick = (key: string, text: string, note: string, checked: boolean) => <label className="flex items-start gap-2 text-slate-800"><input type="checkbox" name={key} defaultChecked={checked} className="mt-0.5 h-4 w-4" /><span>{text}<span className="block text-slate-500">{note}</span></span></label>;
  const radio = (value: string, text: string, note: string, checked: boolean) => <label className="flex items-start gap-2 text-slate-800"><input type="radio" name="cards" value={value} defaultChecked={checked} className="mt-0.5 h-4 w-4" /><span>{text}<span className="block text-slate-500">{note}</span></span></label>;
  const h3 = "font-semibold text-slate-900";
  return (
    <form action={saveBooks} className="space-y-5 text-sm">
      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-900">Your accounting program</h2>
          <span className="flex items-center gap-3"><SubmitButton name="op" value="read" className="font-medium text-blue-700 hover:underline">{`Read the accounts of ${name} again`}</SubmitButton>{link.broken ? <span className={`${pill} bg-red-50 text-red-700`}>Connect again</span> : <span className={`${pill} bg-green-50 text-green-700`}>{name} connected</span>}</span>
        </div>
        <p className="text-slate-600">The company admin connects it. Finance decides here what happens with expenses.</p>
        {tick("send", `Send an approved claim to ${name}`, "As a bill to the employee, with one line per expense and all receipts in one PDF. Only claims that are approved from now on. The bank account of the employee is never sent.", !!s.booksFrom)}
        {tick("readPaid", "When the bill is paid there, mark the claim as paid here", "The app looks every hour. The employee gets the usual email.", s.booksReadPaid)}
        <fieldset className="space-y-3 border-t border-slate-200 pt-4">
          <legend className="sr-only">Paid by company card</legend><h3 className={h3}>Paid by company card</h3>
          {radio("no", "Do not send them", `Choose this when ${name} already gets the card payments from your bank. Otherwise they are booked twice.`, !s.booksCards)}
          {radio("yes", "Send them as card payments", "They go to the account of the card, with the receipt. Nobody is paid back.", s.booksCards)}
          <label className="ml-6 block text-slate-600">Account of the card<select name="cardAccount" defaultValue={banks.some((b) => b.id === s.booksCardAccount) ? s.booksCardAccount! : ""} className={field}><option value="">Choose</option>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.card ? "" : " (bank account)"}</option>)}</select></label>
          {s.booksFrom && s.booksCards && xero && !xero.cardRights && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">One more step: Xero must allow card payments. Your company admin clicks “Connect again” once under Settings, Xero.</p>}
        </fieldset>
        <div className="space-y-1 border-t border-slate-200 pt-4">
          <h3 className={h3}>Money paid in advance</h3>
          <p className="text-slate-600">It is taken off the bill, so the employee gets only the rest.</p>
          <label className="block pt-2 text-slate-600">Account for money in advance<select name="advanceAccount" defaultValue={accounts.some((a) => a.id === s.booksAdvanceAccount) ? s.booksAdvanceAccount! : ""} className={field}><option value="">Choose</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
        </div>
        <SubmitButton name="op" value="save" className={primary}>Save</SubmitButton>
      </section>
      <section className={card}>
        <h2 className="font-semibold text-slate-900">Accounts for the types of expense</h2>
        <p className="mt-1 text-slate-600">Each type uses the GL account that you chose under “Types and limits”. The company admin connects the GL accounts once.</p>
        <div className="mt-3 overflow-x-auto"><table className="w-full text-left">
          <thead className="text-xs text-slate-500"><tr>{["Type", "GL account here", `In ${name}`, ""].map((h) => <th key={h} className="border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{types.map((t) => { const account = t.glAccount && there(t.glAccount); return (
            <tr key={t.id}><td className="py-2.5 pr-4 text-slate-900">{t.name}</td><td className="py-2.5 pr-4">{t.glAccount ? `${t.glAccount.code} ${t.glAccount.name}` : <span className="text-slate-500">none yet</span>}</td><td className="py-2.5 pr-4">{account ?? ""}</td><td className="py-2.5 text-right">{account ? <span className={`${pill} bg-green-50 text-green-700`}>Ready</span> : <span className={`${pill} bg-red-50 text-red-700`}>Missing</span>}</td></tr>
          ); })}</tbody>
        </table></div>
      </section>
    </form>
  );
}
