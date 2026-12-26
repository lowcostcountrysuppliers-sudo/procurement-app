import Link from "next/link";
import { DateInput } from "@/components/date-input";
import { unitPrice } from "@/lib/catalog-shared";
import { db } from "@/lib/db";
import { INVOICE_STATUS, priceOf } from "@/lib/invoice-match";
import { DIMENSIONS, isSearch, lineWhere, searchWhere, type Params } from "@/lib/invoice-search";
import { taxWord } from "@/lib/tax";
import { checkOf, INVOICE_INCLUDE, invoiceWhere, poNumbers, requireInvoices, signed } from "@/lib/invoices";
import { formatDate, formatMoney } from "@/lib/po";
import { Suggest } from "../suggest";
import { Badge, card, field, InvoiceHeader, primary, qty, secondary } from "../ui";

const PAGE = 200;
export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams, { user, access } = await requireInvoices(), seen = await invoiceWhere(user, access), companyIds = access.viewAll ? [access.companyId] : user.memberships.map((m) => m.companyId);
  const tax = taxWord(access.company?.countryCode ?? "");
  const codes = { where: { companyId: { in: companyIds } }, orderBy: { code: "asc" as const } }, asked = isSearch(p), where = { AND: [seen, searchWhere(p)] }, lines = lineWhere(p);
  const [cats, gls, ccs, deps, rows, sums] = await Promise.all([
    db.category.findMany({ where: { tenantId: user.tenantId }, orderBy: { code: "asc" } }), db.glAccount.findMany(codes), db.costCentre.findMany(codes), db.department.findMany({ where: { companyId: { in: companyIds } }, orderBy: { name: "asc" } }),
    asked ? db.invoice.findMany({ where, include: INVOICE_INCLUDE, orderBy: [{ invoiceDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], take: PAGE }) : [],
    asked ? db.invoice.groupBy({ by: ["currencyCode", "kind"], where, _count: true, _sum: { total: true } }) : [],
  ]);
  const count = sums.reduce((a, s) => a + s._count, 0), byCurrency = Map.groupBy(sums, (s) => s.currencyCode), totals = [...byCurrency].map(([c, l]) => formatMoney(l.reduce((a, s) => a + signed(s, s._sum.total), 0), c)).join(" + ");
  const chosen = DIMENSIONS.filter((k) => p[k]?.trim()).length, query = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => !!e[1]?.trim()));
  const code = (x: { id: string; code: string; name: string }) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>;
  const text = (name: string, label: string, num = false) => <label className="block text-sm font-medium text-slate-700">{label}<input name={name} defaultValue={p[name] ?? ""} inputMode={num ? "decimal" : undefined} maxLength={60} className={`${field} font-normal`} /></label>;
  const pick = (name: string, label: string, list: React.ReactNode) => <label className="block text-sm font-medium text-slate-700">{label}<select name={name} defaultValue={p[name] ?? ""} className={`${field} font-normal`}><option value="">All</option>{list}</select></label>;
  const dates = (from: string, to: string, label: string) => <fieldset className="text-sm"><legend className="font-medium text-slate-700">{label}</legend><span className="mt-1 grid grid-cols-2 gap-1">{[[from, "from"], [to, "to"]].map(([n, w]) => <DateInput key={n} name={n} defaultValue={p[n] ?? ""} aria-label={`${label} ${w}`} title={w} className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm" />)}</span></fieldset>;
  // With an item chosen, every line shows what it cost.
  const items = lines && p.item ? rows.flatMap((r) => r.lines.filter((l) => l.itemKey === p.item && (!p.category || l.categoryId === p.category) && (!p.gl || l.glAccountId === p.gl) && (!p.costCentre || l.costCentreId === p.costCentre) && (!p.department || l.departmentId === p.department)).map((l) => ({ r, l }))) : null;
  const th = (h: string, right = false) => <th key={h} className={`whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium ${right ? "text-right" : ""}`}>{h}</th>;
  return (
    <div className="max-w-6xl space-y-5">
      <InvoiceHeader access={access} active="search" intro="Find any invoice, also paid ones.">{asked && count > 0 && <a href={`/invoices/export?${query}`} className={secondary}>Export Excel</a>}</InvoiceHeader>
      <form key={query.toString()} className={`${card} space-y-5`}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Suggest kind="supplier" name="supplier" label="Supplier" placeholder="Type a name or number" value={p.supplier} text={p.supplierText} />{text("number", "Invoice number")}{text("po", "PO number")}
          {pick("status", "Status", Object.entries(INVOICE_STATUS).filter(([k]) => access.viewAll || k !== "DRAFT").map(([k, s]) => <option key={k} value={k}>{s.label}</option>))}
          {dates("from", "to", "Invoice date")}{dates("dueFrom", "dueTo", "Pay by")}{text("min", `Amount from (with ${tax})`, true)}{text("max", `Amount to (with ${tax})`, true)}
        </div>
        <div className="space-y-4 border-t border-slate-200 pt-4">
          <h2 className="font-semibold text-slate-900">Dimensions {chosen > 0 && <span className="ml-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">{chosen} chosen</span>}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Suggest kind="item" name="item" label="Item" placeholder="Part number or name" value={p.item} text={p.itemText} />
            {pick("category", "Category", cats.map(code))}{pick("gl", "GL account", gls.map(code))}{pick("costCentre", "Cost centre", ccs.map(code))}{pick("department", "Department", deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>))}{text("project", "Project number")}
          </div>
        </div>
        <div className="flex gap-2"><button className={primary}>Search</button><Link href="/invoices/search" className={secondary}>Clear</Link></div>
      </form>
      {asked && (
        <section className={`${card} overflow-x-auto`}>
          <h2 className="mb-3 font-semibold text-slate-900">{p.item && p.itemText ? `Item ${p.itemText} · ` : ""}{count} invoice{count === 1 ? "" : "s"}{!p.item && count > 0 && ` · ${totals} with ${tax}`}</h2>
          {items ? (
            <table className="w-full text-left text-sm"><thead className="text-xs text-slate-500"><tr>{th("Invoice date")}{th("Supplier")}{th("Invoice")}{th("Order")}{th("Quantity", true)}{th("Invoice price", true)}{th("Status")}</tr></thead>
              <tbody className="divide-y divide-slate-100">{items.map(({ r, l }) => <tr key={l.id}><td className="whitespace-nowrap py-3 pr-4">{formatDate(r.invoiceDate)}</td><td className="py-3 pr-4 font-semibold text-slate-900">{r.supplier?.name}</td><td className="py-3 pr-4"><Link href={`/invoices/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.number}</Link></td><td className="py-3 pr-4">{l.po?.number ?? "–"}</td><td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{qty(l.quantity)} {l.uom}</td><td className={`whitespace-nowrap py-3 pr-4 text-right font-semibold tabular-nums ${checkOf(l)?.issues.includes("PRICE") ? "text-red-700" : "text-slate-900"}`}>{unitPrice(priceOf(signed(r, l.lineTotal), Number(l.quantity)), r.currencyCode)}</td><td className="py-3"><Badge status={r.status} /></td></tr>)}</tbody></table>
          ) : (
            <table className="w-full text-left text-sm"><thead className="text-xs text-slate-500"><tr>{th("Invoice date")}{th("Supplier")}{th("Invoice")}{th("Order")}{th("Pay by")}{th("Status")}{th(`Total with ${tax}`, true)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{rows.map((r) => <tr key={r.id}><td className="whitespace-nowrap py-3 pr-4">{formatDate(r.invoiceDate) || "–"}</td><td className="py-3 pr-4 font-semibold text-slate-900">{r.supplier?.name ?? r.supplierName ?? "–"}</td><td className="py-3 pr-4"><Link href={`/invoices/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.number ?? "Open"}</Link></td><td className="py-3 pr-4">{poNumbers(r).join(", ") || (r.withoutPo ? "No PO" : "–")}</td><td className="whitespace-nowrap py-3 pr-4">{formatDate(r.dueOn) || "–"}</td><td className="py-3 pr-4"><Badge status={r.status} /></td><td className="whitespace-nowrap py-3 text-right font-semibold tabular-nums">{r.total === null ? "–" : formatMoney(signed(r, r.total), r.currencyCode)}</td></tr>)}</tbody></table>
          )}
          {!count && <p className="py-8 text-center text-sm text-slate-500">Nothing found. Try fewer fields.</p>}
          {count > PAGE && <p className="pt-3 text-sm text-slate-500">The newest {PAGE} are shown. The Excel file has up to 5,000.</p>}
        </section>
      )}
    </div>
  );
}
