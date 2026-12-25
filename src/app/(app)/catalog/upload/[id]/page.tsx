import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canUseCatalog } from "@/lib/catalog";
import { checkPriceList } from "@/lib/catalog-import";
import { CATALOG_FIELDS } from "@/lib/catalog-parse";
import { unitPrice, type Tier } from "@/lib/catalog-shared";
import { formatDate, isoDate, today } from "@/lib/dates";
import { DateInput } from "@/components/date-input";
import { SubmitButton } from "@/components/submit-button";
import { cancelPriceList, chooseListColumns, chooseListSheet, savePriceList } from "../../actions";
import { CatalogHeader, Notice, Tile, card, input, num, primary, secondary } from "../../ui";

const SHOWN = 200;
const cellTh = "whitespace-nowrap py-2 pr-4 font-medium", td = "py-1.5 pr-4";

export default async function CheckListPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser();
  if (!canUseCatalog(user)) return <p className="text-slate-600">The catalog is for buyers and company admins.</p>;
  const { id } = await params, { error } = await searchParams;
  const imp = await db.catalogImport.findFirst({ where: { id, tenantId: user.tenantId, status: "CHECKING" }, omit: { file: true } });
  if (!imp) redirect("/catalog/upload");
  const c = await checkPriceList(imp), cols = c.options.columns, sheets = imp.sheets as { name: string; rows: number | null }[];
  const large = c.changes.filter((x) => x.large).length, nothing = !c.fresh.length && !c.updates.length, tiers = c.read.prices;
  const noCurrency = c.hasPrices && cols.currency === undefined, noUnit = cols.unit === undefined;
  const amount = (price: number, currency: string, breaks: Tier[]) => <>{unitPrice(price, currency)}{breaks.map((b) => <span key={b.qty} className="block text-xs text-slate-500">from {num(b.qty)}: {unitPrice(b.price, currency)}</span>)}</>;
  const heading = (i: number) => c.head[i] || `Column ${i + 1}`;
  return (
    <div className="max-w-5xl space-y-5">
      <CatalogHeader user={user} active="upload" intro={`${c.supplier.name} · ${imp.fileName}. Nothing is saved yet.`} />
      <Notice error={error} />
      {sheets.length > 1 && (
        <form action={chooseListSheet} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="id" value={id} />
          <label className="flex items-center gap-2 text-slate-700">Sheet <select key={imp.sheetName} name="sheet" defaultValue={sheets.findIndex((s) => s.name === imp.sheetName)} className={input}>{sheets.map((s, i) => <option key={i} value={i}>{s.name}{s.rows ? ` (${num(s.rows)} rows)` : ""}</option>)}</select></label>
          <SubmitButton className={secondary}>Use this sheet</SubmitButton>
        </form>
      )}
      {c.missing.length > 0 && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Please show the app where to find: <b>{c.missing.join(", ")}</b>.</p>}
      {c.options.remembered && !c.missing.length && <p role="status" className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">The app uses your column choices from the last list of this supplier.</p>}

      <details className={`${card} text-sm`} open={c.missing.length > 0 || (noCurrency && !c.supplier.currencyCode && !c.options.currency) || nothing}>
        <summary className="cursor-pointer font-semibold text-slate-900">Columns {!c.missing.length && <span className="font-normal text-slate-500">({Object.keys(cols).length + tiers.tiers.length} found, click to change)</span>}</summary>
        <form action={chooseListColumns} className="mt-3 space-y-3">
          <input type="hidden" name="id" value={id} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CATALOG_FIELDS.map((f) => (
              <label key={f.key} className="block text-xs text-slate-500">{f.label}{f.key === "partNo" || f.key === "price" || f.key === "description" ? " *" : ""}
                <select key={cols[f.key] ?? "none"} name={`col_${f.key}`} defaultValue={cols[f.key] ?? ""} className={`${input} mt-1 block w-full`}>
                  <option value="">Not in the file</option>{c.head.map((_, i) => <option key={i} value={i}>{heading(i)}{c.sample[0]?.[i] ? ` (${c.sample[0][i].slice(0, 20)})` : ""}</option>)}</select></label>
            ))}
            {noCurrency && <label className="block text-xs text-slate-500">All prices are in
              <select name="currency" defaultValue={c.options.currency ?? ""} className={`${input} mt-1 block w-full`}><option value="">{c.supplier.currencyCode ? `Supplier's currency (${c.supplier.currencyCode})` : "Choose…"}</option>{c.currencies.map((x) => <option key={x}>{x}</option>)}</select></label>}
            {noUnit && <label className="block text-xs text-slate-500">Unit of new items<input name="unit" maxLength={10} defaultValue={c.options.unit ?? "pcs"} className={`${input} mt-1 block w-full`} /></label>}
          </div>
          {tiers.found > (tiers.tiers.length ? 0 : 1) && <label className="flex items-center gap-2 text-slate-700"><input type="hidden" name="tiersShown" value="1" /><input type="checkbox" name="tiers" defaultChecked={!c.options.noTiers} /> Use the quantity prices{tiers.tiers.length ? `: ${tiers.tiers.map((x) => `from ${num(x.qty)} (${heading(x.column)})`).join(", ")}` : " in this file"}</label>}
          <p className="text-xs text-slate-500">“Price is for this many” is for lists with prices per 100 or per 1,000. The app calculates the price of one.</p>
          <SubmitButton className={secondary}>Use these columns</SubmitButton>
        </form>
      </details>

      {!c.missing.length && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="New items" value={num(c.fresh.length)} note={`${num(c.existing)} in the catalog now`} />
            <Tile label="New prices" value={num(c.changes.length)} note={large ? `${num(large)} large, shown first` : "for existing items"} tone={large ? "amber" : undefined} />
            <Tile label="Other updates" value={num(c.updates.length - c.changes.length)} note={`${num(c.same)} item${c.same === 1 ? "" : "s"} without a change`} />
            <Tile label="With a problem" value={num(c.problems.length)} note={c.problems.length ? "left out, see below" : "none"} tone={c.problems.length ? "amber" : undefined} />
          </div>

          {c.changes.length > 0 && (
            <section className={card}>
              <h2 className="font-semibold text-slate-900">Price changes</h2>
              <p className="text-sm text-slate-600">Changes of {num(c.limit)}% or more are marked and come first.</p>
              <div className="mt-2 max-h-[28rem] overflow-auto">
                <table className="w-full text-left text-sm"><thead className="sticky top-0 bg-white text-xs text-slate-500"><tr>{["Item", "Price now", "New price", "Change"].map((h) => <th key={h} className={cellTh}>{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100 align-top">{c.changes.slice(0, SHOWN).map((x) => (
                    <tr key={x.item.id} className={x.large ? "bg-amber-50" : ""}>
                      <td className={`${td} pl-1`}><span className="font-medium text-slate-900">{x.item.supplierPartNo}</span><span className="block text-xs text-slate-500">{x.row.description ?? x.item.description}</span></td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{x.old ? amount(x.old.price, x.old.currencyCode, x.old.breaks) : "–"}</td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>{amount(x.row.price!, x.row.currency!, x.row.tiers)}</td>
                      <td className={`${td} whitespace-nowrap font-medium tabular-nums ${(x.percent ?? 0) > 0 ? "text-red-700" : (x.percent ?? 0) < 0 ? "text-green-700" : "text-slate-700"}`}>{x.unitFrom ? `Unit: ${x.unitFrom} → ${x.row.unit}` : !x.old ? "First price" : x.percent === null ? "Other currency" : Math.abs(x.percent) < 0.05 ? (x.percent ? "Under 0.1%" : "Quantity prices") : `${x.percent > 0 ? "+" : "−"}${Math.abs(x.percent).toFixed(1)}%`}</td>
                    </tr>
                  ))}</tbody></table>
              </div>
              {c.changes.length > SHOWN && <p className="mt-2 text-xs text-slate-500">The {SHOWN} largest of {num(c.changes.length)} changes are shown.</p>}
            </section>
          )}

          {c.fresh.length > 0 && (
            <section className={`${card} overflow-x-auto`}>
              <h2 className="font-semibold text-slate-900">The first new items, as the app reads them</h2>
              <table className="mt-1 w-full text-left text-sm"><thead className="text-xs text-slate-500"><tr>{["Part number", "ERP part no.", "Description", "Price", "Unit", "Minimum", "Pack", "Delivery", ...(cols.validFrom !== undefined || cols.validTo !== undefined ? ["Valid"] : [])].map((h) => <th key={h} className={cellTh}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100 align-top">{c.fresh.slice(0, 5).map((r) => <tr key={r.key}><td className={`${td} whitespace-nowrap`}>{r.partNo}</td><td className={td}>{r.erpPartNo ?? "–"}</td><td className={td}>{r.description}</td><td className={`${td} whitespace-nowrap tabular-nums`}>{amount(r.price!, r.currency!, r.tiers)}</td><td className={td}>{r.unit ?? c.options.unit ?? "pcs"}</td><td className={td}>{r.minQty ? num(r.minQty) : "–"}</td><td className={td}>{r.packSize ? num(r.packSize) : "–"}</td><td className={`${td} whitespace-nowrap`}>{r.leadTimeDays ? `${r.leadTimeDays} days` : "–"}</td>{(cols.validFrom !== undefined || cols.validTo !== undefined) && <td className={`${td} whitespace-nowrap`}>{formatDate(r.validFrom) || "–"} to {formatDate(r.validTo) || "–"}</td>}</tr>)}</tbody></table>
              <p className="mt-2 text-xs text-slate-500">Compare a few prices with your file before you save.</p>
            </section>
          )}

          {c.problems.length > 0 && <section className={card}><h2 className="font-semibold text-slate-900">Rows with a problem</h2><p className="text-sm text-slate-600">These rows are not saved. To include them, correct your file and upload it again.</p>
            <ul className="mt-2 max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">{c.problems.slice(0, SHOWN).map((p, i) => <li key={i} className="flex gap-4 py-1.5"><span className="w-20 shrink-0 text-slate-500">Row {p.row}</span><span className="text-slate-800">{p.message}</span></li>)}{c.problems.length > SHOWN && <li className="py-1.5 text-slate-500">and {num(c.problems.length - SHOWN)} more</li>}</ul></section>}
          {c.unknownCategories.length > 0 && <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">{c.unknownCategories.length === 1 ? "One category in the file is" : `${c.unknownCategories.length} categories in the file are`} not in your list: {c.unknownCategories.slice(0, 5).join(", ")}{c.unknownCategories.length > 5 ? "…" : ""}. These items are saved without a category. Your admin can add categories in Settings.</p>}

          {(!nothing || c.absent.length > 0) && (
            <form action={savePriceList} className={`${card} space-y-4 text-sm`}>
              <input type="hidden" name="id" value={id} />
              {c.absent.length > 0 && (
                <fieldset className="space-y-2">
                  <legend className="font-semibold text-slate-900">{num(c.absent.length)} item{c.absent.length === 1 ? " is" : "s are"} not in this file</legend>
                  <label className="flex items-center gap-2 text-slate-700"><input type="radio" name="absent" value="keep" defaultChecked /> Keep {c.absent.length === 1 ? "it" : "them"} with the old price</label>
                  <label className="flex items-center gap-2 text-slate-700"><input type="radio" name="absent" value="off" /> Mark {c.absent.length === 1 ? "it" : "them"} as no longer available</label>
                  <details><summary className="cursor-pointer text-blue-700">See {c.absent.length === 1 ? "the item" : "these items"}</summary><ul className="mt-1 max-h-48 overflow-y-auto text-xs text-slate-600">{c.absent.slice(0, SHOWN).map((i) => <li key={i.id} className="py-0.5">{i.supplierPartNo} · {i.description}</li>)}{c.absent.length > SHOWN && <li>and {num(c.absent.length - SHOWN)} more</li>}</ul></details>
                </fieldset>
              )}
              {c.hasPrices && (
                <div className="flex flex-wrap gap-4">
                  <label className="text-slate-700"><span className="block">Prices start on</span><DateInput name="from" defaultValue={isoDate(today())} min={isoDate(today())} required className={`${input} mt-1 block`} /></label>
                  <label className="text-slate-700"><span className="block">Last day (optional)</span><DateInput name="to" defaultValue="" min={isoDate(today())} className={`${input} mt-1 block`} /></label>
                  {(cols.validFrom !== undefined || cols.validTo !== undefined) && <p className="self-end text-xs text-slate-500">Dates in the file are used first.</p>}
                </div>
              )}
              <SubmitButton className={primary}>{nothing ? "Save" : `Save ${num(c.fresh.length + c.updates.length)} item${c.fresh.length + c.updates.length === 1 ? "" : "s"}`}</SubmitButton>
            </form>
          )}
          {nothing && !c.absent.length && <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">{c.same ? "All items and prices in this file are already in the catalog. There is nothing to save." : "The app found no items in this file. Please check the columns above."}</p>}
        </>
      )}
      <form action={cancelPriceList}><input type="hidden" name="id" value={id} /><SubmitButton className="text-sm text-red-600 hover:underline">Cancel this upload</SubmitButton></form>
    </div>
  );
}
