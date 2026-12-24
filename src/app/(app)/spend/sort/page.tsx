import Link from "next/link";
import { hasPermission, requireUser } from "@/lib/auth";
import { canManageSpend, canViewSpend, loadSpend, total, type SpendLine } from "@/lib/spend";
import { SubmitButton } from "@/components/submit-button";
import { deleteRule, saveRule } from "../actions";
import { MissingRates, Notice, SpendHeader, card, money } from "../ui";
import type { SpendRuleField } from "@/generated/prisma/client";

const LIMIT = 100;
const FIELD: Record<SpendRuleField, string> = { CATEGORY_TEXT: "Category in the file", ITEM: "Item", MATERIAL_GROUP: "Material group", SUPPLIER: "Supplier", GL: "GL account", COST_CENTRE: "Cost centre" };
const input = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
const values = (ls: SpendLine[], get: (l: SpendLine) => string | null) => [...new Set(ls.map(get).filter((x): x is string => !!x))];

export default async function SortPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; in?: string }> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const manage = canManageSpend(user), sp = await searchParams, s = await loadSpend(user, sp.in);
  const groups = new Map<string, SpendLine[]>();
  for (const l of s.lines) if (!l.categoryId) { if (!groups.has(l.supplierId)) groups.set(l.supplierId, []); groups.get(l.supplierId)!.push(l); }
  const rows = [...groups].map(([supplierId, ls]) => {
    const facts = ([["CATEGORY_TEXT", values(ls, (l) => l.categoryText)], ["ITEM", values(ls, (l) => l.itemNo)], ["MATERIAL_GROUP", values(ls, (l) => l.materialGroup)], ["GL", values(ls, (l) => l.gl)], ["COST_CENTRE", values(ls, (l) => l.costCentre)]] as [SpendRuleField, string[]][]).filter(([, v]) => v.length);
    return { supplierId, name: s.supplier.get(supplierId)?.name ?? "?", facts, texts: values(ls, (l) => l.description).slice(0, 2), count: ls.length, value: total(ls) };
  }).sort((a, b) => b.value - a.value);
  // One choice per category name from the files sorts many suppliers at once.
  const byText = new Map<string, SpendLine[]>();
  for (const ls of groups.values()) for (const l of ls) if (l.categoryText) { const k = l.categoryText.toLowerCase(); if (!byText.has(k)) byText.set(k, []); byText.get(k)!.push(l); }
  const texts = [...byText].map(([key, ls]) => ({ key, name: ls[0].categoryText!, count: ls.length, suppliers: new Set(ls.map((l) => l.supplierId)).size, value: total(ls) })).sort((a, b) => b.value - a.value).slice(0, 50);
  const active = s.categories.filter((c) => c.isActive), admin = hasPermission(user, "admin.settings");
  const rules = [...s.rules].map((x) => ({ ...x, label: x.field === "SUPPLIER" ? s.supplier.get(x.value)?.name ?? "?" : x.value })).sort((a, b) => a.field.localeCompare(b.field) || a.label.localeCompare(b.label));
  return (
    <div className="max-w-7xl space-y-5">
      <SpendHeader active="sort" s={s} path="/spend/sort" filter={{ in: sp.in }} manage={manage} toSort={rows.length} intro="Purchases the app could not put in a category by itself." />
      <Notice msg={sp.msg} error={sp.error} />
      <MissingRates s={s} />
      {!active.length && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">There are no categories yet. {admin ? <Link href="/settings/categories" className="font-medium underline">Add them in Settings</Link> : "Ask your company admin to add them in Settings."}</p>}
      {rows.length ? (
        <>
          <p className="text-sm text-slate-700">{rows.length} supplier{rows.length === 1 ? "" : "s"}, {money(rows.reduce((x, y) => x + y.value, 0), s.currency)} in total, all years. {manage && "Choose a category once, and the app sorts the same purchases next time."}</p>
          {manage && texts.length > 0 && (
            <section className={`${card} text-sm`}>
              <h2 className="font-semibold text-slate-900">Categories in your files</h2>
              <p className="text-slate-600">Start here: say once which of your categories each name means. This sorts many suppliers at the same time.</p>
              <ul className="mt-2 divide-y divide-slate-100">
                {texts.map((x) => (
                  <li key={x.key} className="flex flex-wrap items-center gap-3 py-2">
                    <span className="min-w-48 flex-1"><span className="font-medium text-slate-900">{x.name}</span><span className="block text-xs text-slate-500">{x.count.toLocaleString("en-GB")} purchase{x.count === 1 ? "" : "s"}, {x.suppliers} supplier{x.suppliers === 1 ? "" : "s"}</span></span>
                    <span className="tabular-nums">{money(x.value, s.currency)}</span>
                    <form action={saveRule} className="flex gap-2"><input type="hidden" name="target" value={`CATEGORY_TEXT|${x.name}`} />
                      <select name="categoryId" required defaultValue="" aria-label={`Category for the name ${x.name}`} className={`${input} w-44`}><option value="" disabled>Choose…</option>{active.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>
                      <SubmitButton className="rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800">Save</SubmitButton></form>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3 font-medium">Supplier</th><th className="px-4 py-3 font-medium">What the app knows</th><th className="px-4 py-3 text-right font-medium">Amount</th>{manage && <th className="px-4 py-3 font-medium">Category, and remember it for</th>}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, LIMIT).map((g) => (
                  <tr key={g.supplierId}>
                    <td className="px-4 py-3"><Link href={`/spend/lines?year=all&category=none&supplier=${g.supplierId}`} className="font-medium text-blue-700 hover:underline">{g.name}</Link><span className="block text-xs text-slate-500">{g.count} purchase{g.count === 1 ? "" : "s"}</span></td>
                    <td className="px-4 py-3 text-slate-700">{g.facts.map(([k, v]) => <span key={k} className="block">{FIELD[k]} {v.slice(0, 3).join(", ")}{v.length > 3 ? ` and ${v.length - 3} more` : ""}</span>)}{g.texts.map((x) => <span key={x} className="block max-w-xs truncate text-xs text-slate-500">{x}</span>)}{!g.facts.length && !g.texts.length && "–"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(g.value, s.currency)}</td>
                    {manage && (
                      <td className="px-4 py-3">
                        <form action={saveRule} className="flex flex-wrap gap-2">
                          <select name="categoryId" required defaultValue="" aria-label={`Category for ${g.name}`} className={`${input} w-44`}><option value="" disabled>Choose…</option>{active.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>
                          <select name="target" aria-label={`Remember for ${g.name}`} className={`${input} w-48`}>
                            <option value={`SUPPLIER|${g.supplierId}`}>This supplier</option>
                            {g.facts.flatMap(([k, v]) => v.slice(0, 20).map((x) => <option key={`${k}|${x}`} value={`${k}|${x}`}>{FIELD[k]} {x}</option>))}
                          </select>
                          <SubmitButton className="rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800">Save</SubmitButton>
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > LIMIT && <p className="text-sm text-slate-500">The {LIMIT} largest are shown. The next ones appear when these are done.</p>}
        </>
      ) : <p className="rounded-xl bg-green-50 px-4 py-6 text-center text-sm text-green-700">✓ All purchases have a category.</p>}

      <section className={`${card} text-sm`}>
        <h2 className="font-semibold text-slate-900">How the app sorts</h2>
        <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-slate-700"><li>The category chosen on the PO line or in the uploaded file</li><li>Your saved rules, in this order: item, category in the file, material group, supplier, GL account, cost centre</li><li>The category of the supplier in the Supplier Master</li><li>If nothing fits, the purchase waits in the list above</li></ol>
        <details className="mt-4 border-t border-slate-100 pt-3" open={rules.length > 0 && rules.length <= 10}>
          <summary className="cursor-pointer font-semibold text-slate-900">Saved rules ({rules.length})</summary>
          {!rules.length && <p className="mt-2 text-slate-500">No rules yet. They are created when you sort the purchases above.</p>}
          <ul className="mt-2 divide-y divide-slate-100">
            {rules.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-48 flex-1"><span className="text-slate-500">{FIELD[x.field]}</span> {x.label}</span>
                {manage ? (
                  <>
                    <form action={saveRule} className="flex gap-2"><input type="hidden" name="target" value={`${x.field}|${x.value}`} />
                      <select key={x.categoryId} name="categoryId" defaultValue={x.categoryId} aria-label={`Category for ${x.label}`} className={`${input} w-48`}>{s.categories.filter((c) => c.isActive || c.id === x.categoryId).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>
                      <SubmitButton className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Change</SubmitButton></form>
                    <form action={deleteRule}><input type="hidden" name="id" value={x.id} /><SubmitButton className="px-2 py-1.5 text-red-600 hover:underline">Remove</SubmitButton></form>
                  </>
                ) : <span>{s.category.get(x.categoryId)?.name}</span>}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}
