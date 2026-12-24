import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageSpend, spendCompanyIds } from "@/lib/spend";
import { checkImport, type ImportOptions } from "@/lib/spend-import";
import { FIELDS, readTerm, termName } from "@/lib/spend-parse";
import { formatDate, formatMoney } from "@/lib/po";
import { SubmitButton } from "@/components/submit-button";
import { chooseColumns, chooseSheet, leaveOutRows, removeImport, savePurchases } from "../../actions";
import { Notice, Tile, card, money, primary, secondary } from "../../ui";

const input = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";

export default async function CheckUploadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; col?: string }> }) {
  const user = await requireUser();
  if (!canManageSpend(user)) return <p className="text-slate-600">Only buyers and company admins can upload purchases.</p>;
  const { id } = await params, { error, col } = await searchParams;
  const imp = await db.spendImport.findFirst({ where: { id, tenantId: user.tenantId, companyId: { in: spendCompanyIds(user) }, status: "CHECKING" }, omit: { file: true } });
  if (!imp) redirect("/spend/upload");
  const c = await checkImport(imp), options = imp.options as ImportOptions, cols = options.columns ?? {};
  const [currencies, suppliers] = await Promise.all([
    db.currency.findMany({ orderBy: { code: "asc" }, select: { code: true } }),
    c.names.length ? db.supplier.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" }, select: { name: true, number: true } }) : [],
  ]);
  const similar = c.names.map((n, i) => ({ ...n, i })).filter((n) => n.suggestion), fresh = c.names.map((n, i) => ({ ...n, i })).filter((n) => !n.suggestion);
  const ccy = c.company.currencyCode, sheets = imp.sheets as { name: string; rows: number | null }[];
  // The values of the column chosen for leaving out rows, most frequent first.
  const pick = col !== undefined && c.head[Number(col)] !== undefined ? Number(col) : null;
  const counts = new Map<string, number>();
  if (pick !== null) for (const r of c.body) { const v = (r[pick] ?? "").trim(); counts.set(v, (counts.get(v) ?? 0) + 1); }
  const outNow = new Set(c.leaveOut.filter((x) => x.column === pick).map((x) => x.value));
  const choices = [...counts].sort((a, b) => Number(outNow.has(b[0])) - Number(outNow.has(a[0])) || b[1] - a[1]);
  const list = (rows: { row: number; message: string }[]) => <ul className="mt-2 max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">{rows.slice(0, 200).map((p) => <li key={p.row} className="flex gap-4 py-1.5"><span className="w-20 shrink-0 text-slate-500">Row {p.row}</span><span className="text-slate-800">{p.message}</span></li>)}{rows.length > 200 && <li className="py-1.5 text-slate-500">and {rows.length - 200} more</li>}</ul>;
  const nameRow = (n: (typeof similar)[number]) => (
    <tr key={n.key}>
      <td className="py-2 pr-4"><input type="hidden" name={`name_${n.i}`} value={n.key} /><span className="font-medium text-slate-900">{n.name}</span><span className="block text-xs text-slate-500">{n.rows} row{n.rows === 1 ? "" : "s"}</span></td>
      <td className="py-2 pr-4"><select name={`choice_${n.i}`} defaultValue={n.suggestion ? `s:${n.suggestion.id}` : "new"} aria-label={`What to do with ${n.name}`} className={`${input} w-72 max-w-full`}>
        {n.suggestion && <option value={`s:${n.suggestion.id}`}>The same as {n.suggestion.name}</option>}<option value="new">New supplier</option><option value="skip">Leave these rows out</option></select></td>
      <td className="py-2"><input name={`other_${n.i}`} list="all-suppliers" placeholder="or type another supplier" aria-label={`Another supplier for ${n.name}`} className={`${input} w-56`} /></td>
    </tr>
  );
  const term = (v: string | null) => { const t = readTerm(v); return t ? termName(t) : v ? "not clear" : "–"; };
  const thead = <thead className="text-xs text-slate-500"><tr><th className="py-2 pr-4 font-medium">Name in your file</th><th className="py-2 pr-4 font-medium">What is it?</th><th className="py-2 font-medium"></th></tr></thead>;
  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/spend/upload" className="text-sm text-blue-700 hover:underline">← Uploads</Link>
      <div><h1 className="text-2xl font-semibold text-slate-900">Check your file</h1><p className="text-sm text-slate-600">{imp.fileName}, {c.total.toLocaleString("en-GB")} row{c.total === 1 ? "" : "s"}. Nothing is saved until you click the button at the bottom.</p></div>
      <Notice error={error} />
      {sheets.length > 1 && (
        <form action={chooseSheet} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="id" value={id} />
          <label className="text-slate-700">Sheet <select key={imp.sheetName} name="sheet" defaultValue={sheets.findIndex((x) => x.name === imp.sheetName)} className={`${input} ml-1`}>{sheets.map((x, i) => <option key={i} value={i}>{x.name}{x.rows ? ` (${x.rows.toLocaleString("en-GB")} rows)` : ""}</option>)}</select></label>
          <SubmitButton className={secondary}>Use this sheet</SubmitButton>
        </form>
      )}
      {options.remembered && <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">This file has the same columns as an earlier one, so the app used your choices from that time.</p>}
      {c.currencyWarning && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">The heading “{c.head[cols.amount!]}” says the amounts are in <b>{c.currencyWarning}</b>, but you chose something else. If the heading is right, open Columns, set Currency to “Not in the file” and choose {c.currencyWarning}.</p>}
      {c.kindWarning && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">The amounts come from “{c.head[cols.amount!].trim()}” and the currency from “{c.head[cols.currency!].trim()}”. Please check that they belong together. If the amounts are already converted, open Columns, set Currency to “Not in the file” and choose their currency.</p>}
      {c.missing.length > 0 && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Please show the app where to find: <b>{c.missing.map((m) => m.label.toLowerCase()).join(", ")}</b>.</p>}

      <details className={`${card} text-sm`} open={c.missing.length > 0 || !!c.currencyWarning || c.kindWarning}>
        <summary className="cursor-pointer font-semibold text-slate-900">Columns {c.missing.length === 0 && <span className="font-normal text-slate-500">({Object.keys(cols).length} found, click to change)</span>}</summary>
        <form action={chooseColumns} className="mt-3 space-y-3">
          <input type="hidden" name="id" value={id} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FIELDS.map((f) => (
              <label key={f.key} className="block text-xs text-slate-500">{f.label}{f.required ? " *" : ""}
                <select key={cols[f.key] ?? "none"} name={`col_${f.key}`} defaultValue={cols[f.key] ?? ""} className={`${input} mt-1 block w-full ${f.required && cols[f.key] === undefined && !(f.key === "currency" && options.currency) ? "border-amber-500" : ""}`}>
                  <option value="">Not in the file</option>{c.head.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}{c.sample[0]?.[i] ? ` (${c.sample[0][i].slice(0, 20)})` : ""}</option>)}</select></label>
            ))}
            {c.allowCurrency && <label className="block text-xs text-slate-500">All amounts are in
              <select name="currency" defaultValue={options.currency ?? ""} className={`${input} mt-1 block w-full`}><option value="">Choose…</option>{currencies.map((x) => <option key={x.code}>{x.code}</option>)}</select></label>}
          </div>
          <SubmitButton className={secondary}>Use these columns</SubmitButton>
          <p className="text-xs text-slate-500">Other columns in your file are kept too, so they can be used later.</p>
        </form>
      </details>

      {c.missing.length === 0 && c.internal && (
        <form action={leaveOutRows} className="flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="column" value={c.internal.column} /><input type="hidden" name="value" value={c.internal.value} /><input type="hidden" name="mode" value="add" />
          <span>{c.internal.rows.toLocaleString("en-GB")} rows are marked “{c.internal.value}” in the column “{c.head[c.internal.column].trim()}”. Purchases from your own group companies are usually not counted as spend.</span>
          <SubmitButton className="rounded-md border border-amber-400 bg-white px-3 py-1.5 font-medium hover:bg-amber-100">Leave these rows out</SubmitButton>
        </form>
      )}
      {c.missing.length === 0 && (
        <details className={`${card} text-sm`} open={pick !== null}>
          <summary className="cursor-pointer font-semibold text-slate-900">Leave out rows <span className="font-normal text-slate-500">({c.leaveOut.length ? c.leaveOut.slice(0, 5).map((x) => `${c.head[x.column].trim()}: ${x.value || "empty"}`).join(", ") : "optional"})</span></summary>
          <p className="mt-2 text-slate-600">For example purchases from your own group companies, or cancelled orders.</p>
          <form method="get" className="mt-3 flex flex-wrap items-center gap-2">
            <select key={pick ?? "none"} name="col" defaultValue={pick ?? c.leaveOut[0]?.column ?? ""} aria-label="Column to look at" className={input}><option value="" disabled>Choose a column…</option>{c.head.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select>
            <button className={secondary}>Show its values</button>
          </form>
          {pick !== null && (
            <form action={leaveOutRows} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="column" value={pick} />
              <p className="text-slate-700">Tick the values to leave out:</p>
              <div className="max-h-64 space-y-1 overflow-y-auto">{choices.slice(0, 100).map(([v, n]) => <label key={v} className="flex items-center gap-2"><input type="checkbox" name="value" value={v} defaultChecked={outNow.has(v)} />{v.slice(0, 100) || "(empty)"} <span className="text-slate-500">{n.toLocaleString("en-GB")} row{n === 1 ? "" : "s"}</span></label>)}</div>
              {choices.length > 100 && <p className="text-xs text-slate-500">The 100 most frequent of {choices.length.toLocaleString("en-GB")} values are shown.</p>}
              <SubmitButton className={secondary}>Apply</SubmitButton>
            </form>
          )}
        </details>
      )}
      {c.missing.length === 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Ready to save" value={c.ready.length.toLocaleString("en-GB")} note="purchases" />
            <Tile label="Total of these rows" value={money(c.sum, ccy)} note={c.noRate ? `${c.noRate} rows have no exchange rate yet` : c.fileSum ? `${money(c.fileSum.sum, c.fileSum.currency)} in your file, please compare` : "please compare with your own total"} />
            <Tile label="Skipped" value={c.skipped.length.toLocaleString("en-GB")} note="left out or already in this app" />
            <Tile label="With a problem" value={c.problems.length.toLocaleString("en-GB")} note={c.problems.length ? "see below" : "none"} tone={c.problems.length ? "amber" : undefined} />
          </div>
          {c.ready.length > 0 && (
            <section className={`${card} overflow-x-auto`}>
              <h2 className="font-semibold text-slate-900">The first rows, as the app reads them</h2>
              <table className="mt-1 w-full text-left text-sm"><thead className="text-xs text-slate-500"><tr>{["Date", "Supplier", "Amount", "Category", "GL account", "Cost centre", ...(cols.paymentTerm !== undefined ? ["Payment terms"] : []), ...(cols.buyer !== undefined ? ["Buyer"] : []), "Description"].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">{c.ready.slice(0, 5).map((r) => <tr key={r.row}><td className="whitespace-nowrap py-1.5 pr-4">{formatDate(r.date)}</td><td className="py-1.5 pr-4">{r.name}</td><td className="whitespace-nowrap py-1.5 pr-4 tabular-nums">{formatMoney(r.amount, r.currencyCode)}</td><td className="py-1.5 pr-4">{r.categoryText ?? (r.categoryId ? "✓" : "–")}</td><td className="py-1.5 pr-4">{r.glCode ?? "–"}</td><td className="py-1.5 pr-4">{r.costCentre ?? "–"}</td>{cols.paymentTerm !== undefined && <td className="whitespace-nowrap py-1.5 pr-4">{term(r.paymentTerm)}</td>}{cols.buyer !== undefined && <td className="py-1.5 pr-4">{r.buyer ?? "–"}</td>}<td className="py-1.5">{r.description ?? "–"}</td></tr>)}</tbody></table>
              <p className="mt-2 text-xs text-slate-500">Check the dates and amounts. Day and month must not be swapped.</p>
            </section>
          )}
          {c.problems.length > 0 && <section className={card}><h2 className="font-semibold text-slate-900">Rows with a problem</h2><p className="text-sm text-slate-600">These rows are left out. To include them, correct your file, cancel this upload and upload the file again.</p>{list(c.problems)}</section>}
          {c.skipped.length > 0 && <details className={`${card} text-sm`}><summary className="cursor-pointer font-semibold text-slate-900">Skipped rows ({c.skipped.length})</summary>{list(c.skipped)}</details>}
          {c.unknownCategories.length > 0 && <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">{c.unknownCategories.length === 1 ? "One category in your file is" : `${c.unknownCategories.length} categories in your file are`} not in your list: {c.unknownCategories.slice(0, 5).join(", ")}{c.unknownCategories.length > 5 ? "…" : ""}. You can choose the right ones under To sort after saving.</p>}

          {c.unknownTerms.length > 0 && <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">Some payment terms in your file do not say a number of days: {c.unknownTerms.slice(0, 5).join(", ")}{c.unknownTerms.length > 5 ? "…" : ""}. For these purchases the app uses the payment terms of the supplier in your Supplier Master.</p>}

          <form action={savePurchases} className="space-y-5">
            <input type="hidden" name="id" value={id} />
            <datalist id="all-suppliers">{suppliers.map((s) => <option key={s.number} value={`${s.name} (${s.number})`} />)}</datalist>
            {similar.length > 0 && <section className={`${card} overflow-x-auto`}><h2 className="font-semibold text-slate-900">Is this the same supplier?</h2><p className="text-sm text-slate-600">These names look like suppliers you already have. The app remembers your answer for the next file.</p><table className="mt-1 w-full text-left text-sm">{thead}<tbody className="divide-y divide-slate-100">{similar.map(nameRow)}</tbody></table></section>}
            {fresh.length > 0 && <details className={`${card} text-sm`} open={fresh.length <= 10}><summary className="cursor-pointer font-semibold text-slate-900">New suppliers ({fresh.length})</summary><p className="mt-1 text-slate-600">These are not in your Supplier Master. They will be added as drafts, so you can complete them later.</p><div className="overflow-x-auto"><table className="mt-1 w-full text-left">{thead}<tbody className="divide-y divide-slate-100">{fresh.map(nameRow)}</tbody></table></div></details>}
            {c.ready.length > 0 && <SubmitButton className={primary}>Save {c.ready.length === 1 ? "this row" : `these ${c.ready.length.toLocaleString("en-GB")} good rows`}</SubmitButton>}
          </form>
        </>
      )}
      <form action={removeImport}><input type="hidden" name="id" value={id} /><SubmitButton className="text-sm text-red-600 hover:underline">Cancel this upload</SubmitButton></form>
    </div>
  );
}
