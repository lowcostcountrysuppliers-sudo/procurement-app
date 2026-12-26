import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { today } from "@/lib/dates";
import { db } from "@/lib/db";
import { invoiceReader, stuck } from "@/lib/invoice-ai";
import { taxWord } from "@/lib/tax";
import { addDays, doubleOf, forMeWhere, INVOICE_INCLUDE, invoiceSettings, invoiceWhere, paidPeriod, paidTotals, poNumbers, requireInvoices, signed, statusText, withWhom } from "@/lib/invoices";
import { formatDate, formatMoney, toCompanyCurrency } from "@/lib/po";
import type { InvoiceStatus, Prisma } from "@/generated/prisma/client";
import { typeByHand } from "./actions";
import { Badge, card, InvoiceHeader, Notice, secondary } from "./ui";
import { PaidOverview } from "./paid-overview";
import { Upload } from "./upload";

const DONE: InvoiceStatus[] = ["PAID", "CANCELLED"];
const CARDS = [
  { key: "READY", label: "Ready to pay", note: "", status: ["READY"] }, { key: "DIFFERENCE", label: "Difference found", note: ", with the buyer", status: ["DIFFERENCE"] },
  { key: "WAITING_GOODS", label: "Waiting for the goods", note: "", status: ["WAITING_GOODS"] }, { key: "IN_APPROVAL", label: "In approval", note: "", status: ["IN_APPROVAL"] },
] as const;

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams, { user, access, company } = await requireInvoices(), show = sp.show ?? "all";
  if (access.finance) {
    const late = await db.invoice.findMany({ where: { companyId: access.companyId, reading: "READING" }, select: { id: true, reading: true, updatedAt: true } });
    await db.invoice.updateMany({ where: { id: { in: late.filter(stuck).map((i) => i.id) } }, data: { reading: "FAILED" } });
  }
  const seen = await invoiceWhere(user, access), mine = await forMeWhere(user, access), now = today(), week = addDays(now, 7), open = { status: { notIn: DONE } };
  const filters: { key: string; label: string; where: Prisma.InvoiceWhereInput }[] = [
    { key: "all", label: "All", where: open }, { key: "me", label: "For me", where: mine }, { key: "week", label: "Due in 7 days", where: { AND: [open, { dueOn: { lte: week } }] } },
    { key: "later", label: "Later", where: { AND: [open, { OR: [{ dueOn: { gt: week } }, { dueOn: null }] }] } }, { key: "hold", label: "On hold", where: { status: { in: ["ON_HOLD", "WAITING_CREDIT"] } } }, { key: "done", label: "Done", where: { status: { in: DONE } } },
  ];
  const status = CARDS.find((c) => c.key === sp.status), active = status ? null : filters.find((f) => f.key === show) ?? filters[0];
  const period = access.finance && active?.key === "done" ? paidPeriod(sp.paid) : null;
  const paid = access.finance && active?.key === "done" ? await paidTotals(access.companyId, company.currencyCode) : [];
  const [counts, sums, rows, settings] = await Promise.all([
    Promise.all(filters.map((f) => db.invoice.count({ where: { AND: [seen, f.where] } }))),
    db.invoice.groupBy({ by: ["status", "currencyCode", "kind"], where: { AND: [seen, open] }, _count: true, _sum: { total: true } }),
    db.invoice.findMany({ where: { AND: [seen, status ? { status: { in: [...status.status] } } : period?.where ?? active!.where] }, include: INVOICE_INCLUDE, orderBy: active?.key === "done" ? [{ paidOn: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }] : [{ dueOn: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }], take: 200 }),
    access.finance ? invoiceSettings(access.companyId) : null,
  ]);
  const cards = await Promise.all(CARDS.map(async (c) => {
    const list = sums.filter((s) => (c.status as readonly string[]).includes(s.status));
    const parts = await Promise.all(list.map((s) => toCompanyCurrency(signed(s, s._sum.total), s.currencyCode, company.currencyCode)));
    return { ...c, n: list.reduce((a, s) => a + s._count, 0), sum: parts.reduce<number>((a, v) => a + (v ?? 0), 0), missing: parts.includes(null) };
  }));
  const extra = await Promise.all(rows.map(async (r) => ({ who: await withWhom(r), doubled: r.status === "DRAFT" && !!(await doubleOf(r)) })));
  return (
    <div className="max-w-6xl space-y-5">
      <InvoiceHeader access={access} active="all" intro="The app compares each invoice with the order and with the goods that arrived.">
        {access.finance && <form action={typeByHand}><SubmitButton className={secondary}>Type by hand</SubmitButton></form>}
      </InvoiceHeader>
      <Notice msg={sp.msg} error={sp.error} />
      {access.finance && <Upload reading={rows.some((r) => r.reading === "READING")} ai={invoiceReader() && !!settings?.aiReading} />}
      <nav aria-label="Filter" className="flex flex-wrap gap-2">
        {filters.map((f, i) => <Link key={f.key} href={f.key === "all" ? "/invoices" : `/invoices?show=${f.key}`} aria-current={active?.key === f.key ? "true" : undefined} className={`rounded-full border px-4 py-1.5 text-sm font-medium ${active?.key === f.key ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{f.label} {counts[i]}</Link>)}
      </nav>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.key} href={status?.key === c.key ? "/invoices" : `/invoices?status=${c.key}`} className={`block rounded-2xl border bg-white p-4 hover:border-blue-300 ${status?.key === c.key ? "border-blue-600" : "border-slate-200"}`}>
            <span className="block text-sm font-semibold text-slate-900">{c.label}</span><span className="mt-0.5 block text-2xl font-bold tabular-nums text-slate-900">{formatMoney(c.sum, company.currencyCode)}</span>
            <span className="block text-xs text-slate-500">{c.n} invoice{c.n === 1 ? "" : "s"}{c.n > 0 && c.note}{c.missing && ", some without an exchange rate"}</span>
          </Link>
        ))}
      </div>
      {paid.length > 0 && <PaidOverview totals={paid} year={period?.year ?? paid[0].year} month={period?.month ?? null} currency={company.currencyCode} tax={taxWord(company.countryCode)} />}
      <section className={`${card} overflow-x-auto`}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500"><tr>{["Supplier", "Invoice", "Order", active?.key === "done" ? "Paid on" : "Pay by", "Status", `Total with ${taxWord(company.countryCode)}`].map((h, i) => <th key={h} className={`whitespace-nowrap border-b border-slate-200 pb-2 pr-4 font-medium ${i === 5 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={r.id} className="align-top">
                <td className="py-3 pr-4 font-semibold text-slate-900">{r.supplier?.name ?? r.supplierName ?? <span className="font-normal text-slate-500">Not known yet</span>}</td>
                <td className="py-3 pr-4"><Link href={`/invoices/${r.id}`} className="font-semibold text-blue-700 hover:underline">{r.number ?? "Open"}</Link></td>
                <td className="py-3 pr-4">{poNumbers(r).slice(0, 2).join(", ") || (r.withoutPo ? "No PO" : "–")}{poNumbers(r).length > 2 && ` and ${poNumbers(r).length - 2} more`}</td>
                <td className="whitespace-nowrap py-3 pr-4">{formatDate(active?.key === "done" ? r.paidOn : r.dueOn) || "–"}</td>
                <td className="py-3 pr-4"><Badge status={r.status} text={r.reading === "READING" ? "Reading…" : statusText({ ...r, doubled: extra[i].doubled })} /><span className="mt-0.5 block text-xs text-slate-500">{extra[i].who}</span></td>
                <td className="whitespace-nowrap py-3 text-right font-semibold tabular-nums text-slate-900">{r.total === null ? "–" : formatMoney(signed(r, r.total), r.currencyCode)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="py-10 text-center text-slate-500">{active?.key === "me" ? "Nothing waits for you." : active?.key === "all" && access.finance ? "No open invoices. Upload the first one above." : "No invoices here."}</td></tr>}
          </tbody>
        </table>
        {rows.length === 200 && <p className="pt-3 text-sm text-slate-500">The first 200 are shown. Use Search to find others.</p>}
      </section>
    </div>
  );
}
