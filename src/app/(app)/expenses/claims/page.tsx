import Link from "next/link";
import { shownLink } from "@/lib/books-sync";
import { db } from "@/lib/db";
import { SubmitButton } from "@/components/submit-button";
import { claimFilter, claimWhere, exportBatches, FILTERS, newForAccounts } from "@/lib/expense-export";
import { countText, requireExpenses, toPay } from "@/lib/expenses";
import { CLAIM_STATUS, fullDate, plural, sum } from "@/lib/expense-rules";
import { formatMoney } from "@/lib/po";
import { card, ExpenseHeader, Notice, primary, secondary, Status } from "../ui";

const PAGE = 100;
export default async function AllClaimsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams, f = claimFilter(sp);
  const { access, company, settings } = await requireExpenses("viewAll");
  const companyId = access.companyId, where = claimWhere(companyId, f);
  const [claims, count, people, departments, fresh, batches] = await Promise.all([
    db.expenseClaim.findMany({ where, include: { user: { select: { name: true } }, department: true, _count: { select: { expenses: true } }, expenses: { select: { warnings: true } } }, orderBy: { submittedAt: "desc" }, take: PAGE }),
    db.expenseClaim.count({ where }),
    db.user.findMany({ where: { expenseClaims: { some: { companyId, status: { not: "DRAFT" } } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.department.findMany({ where: { companyId, expenseClaims: { some: {} } }, orderBy: { name: "asc" } }),
    db.expenseClaim.count({ where: await newForAccounts(companyId) }), exportBatches(companyId),
  ]);
  const link = await shownLink(companyId);
  const query = new URLSearchParams(FILTERS.flatMap((k) => (f[k] ? [[k, f[k]!]] : []))).toString();
  const select = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
  return (
    <div className="max-w-6xl space-y-5">
      <ExpenseHeader access={access} active="claims" intro="Every claim that was sent, from all colleagues." />
      <Notice msg={sp.msg} error={sp.error} />
      {access.finance && (
        <section className={`${card} flex flex-wrap items-center justify-between gap-4 text-sm`}>
          <div className="max-w-xl">
            <h2 className="font-semibold text-slate-900">For your accounts</h2>
            <p className="mt-1 text-slate-600">One file with an Excel list and all receipts, named by claim number. Approved claims are included once, so nothing is booked twice.{link && settings.booksFrom ? ` What is in ${link.program} is left out.` : ""}</p>
            {batches.length > 0 && <p className="mt-2 text-slate-500">Download again: {batches.map((b, i) => <span key={b.at}>{i > 0 && ", "}<a href={`/expenses/export?batch=${encodeURIComponent(b.at)}`} className="text-blue-700 hover:underline">{fullDate(new Date(b.at))} ({plural(b.claims, "claim")})</a></span>)}</p>}
          </div>
          {fresh ? <form action="/expenses/export" method="post"><button className={primary}>Export {plural(fresh, "new claim")}</button></form> : <span className="text-slate-500">No new claims to export.</span>}
        </section>
      )}
      <form className="flex flex-wrap items-center gap-2">
        <select name="status" defaultValue={f.status ?? ""} aria-label="Status" className={select}><option value="">Every status</option>{Object.entries(CLAIM_STATUS).filter(([k]) => k !== "DRAFT").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select name="person" defaultValue={f.person ?? ""} aria-label="Person" className={select}><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {departments.length > 0 && <select name="department" defaultValue={f.department ?? ""} aria-label="Department" className={select}><option value="">All departments</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        <label className="flex items-center gap-2 text-sm text-slate-600">Sent in<input type="month" name="month" defaultValue={f.month ?? ""} className={select} /></label>
        <SubmitButton className={secondary}>Show</SubmitButton>
        {query && <Link href="/expenses/claims" className="text-sm text-blue-700 hover:underline">Clear</Link>}
        {claims.length > 0 && <a href={`/expenses/export?${query}`} className="ml-auto text-sm text-blue-700 hover:underline">Download this list as Excel</a>}
      </form>
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Claim", "Person", "Sent", "Status", "Total", "To pay back"].map((h, i) => <th key={h} className={`px-4 py-3 font-medium ${i > 3 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {claims.map((c) => {
              const w = c.expenses.reduce((n, e) => n + e.warnings.length, 0);
              return (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3"><Link href={`/expenses/claims/${c.id}`} className="font-medium text-blue-700 hover:underline">{c.number}</Link><span className="block max-w-64 truncate text-xs text-slate-500">{c.title} · {countText(c._count.expenses)}{w ? ` · ${plural(w, "warning")}` : ""}</span></td>
                  <td className="px-4 py-3">{c.user.name}<span className="block text-xs text-slate-500">{c.department?.name}</span></td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{c.submittedAt && fullDate(c.submittedAt)}</td>
                  <td className="px-4 py-3"><Status status={c.status} nothingToPay={c.status === "PAID" && !c.paidOn} />{c.status === "APPROVED" && c.dueOn && <span className="block text-xs text-slate-500">due {fullDate(c.dueOn)}</span>}{c.status === "PAID" && c.paidOn && <span className="block text-xs text-slate-500">{fullDate(c.paidOn)}</span>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatMoney(c.total, c.currencyCode)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{formatMoney(c.status === "REJECTED" ? 0 : toPay(c), c.currencyCode)}</td>
                </tr>
              );
            })}
            {!claims.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">{query ? "No claims match." : "Nobody has sent expenses yet."}</td></tr>}
          </tbody>
          {claims.length > 1 && <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold"><tr><td colSpan={4} className="px-4 py-3">{count > PAGE ? `The newest ${PAGE} of ${count} claims` : plural(count, "claim")}</td><td className="px-4 py-3 text-right tabular-nums">{formatMoney(sum(claims.map((c) => Number(c.total))), company.currencyCode)}</td><td className="px-4 py-3 text-right tabular-nums">{formatMoney(sum(claims.map((c) => (c.status === "REJECTED" ? 0 : toPay(c)))), company.currencyCode)}</td></tr></tfoot>}
        </table>
      </section>
    </div>
  );
}
