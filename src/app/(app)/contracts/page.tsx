import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageContracts, canViewContracts, contractVisibleWhere, PREPARING_STATUSES, CONTRACT_STATUS_LABEL, CONTRACT_STATUS_STYLE, getContractTypes, noticeDeadline, valueInYear, daysUntil, daysFromNow } from "@/lib/contracts";
import { formatDate, formatMoney, toCompanyCurrency } from "@/lib/po";
import type { ContractStatus, Prisma } from "@/generated/prisma/client";


export default async function ContractsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) return <p className="text-slate-600">You do not have access to contracts.</p>;
  const { q = "", status = "", type = "", owner = "" } = await searchParams;
  const companyIds = [...new Set(user.memberships.map((m) => m.companyId))];
  const base: Prisma.ContractWhereInput = { tenantId: user.tenantId, companyId: { in: companyIds }, AND: [(await contractVisibleWhere(user)) as Prisma.ContractWhereInput] };
  const soon = daysFromNow(90);
  const where: Prisma.ContractWhereInput = {
    ...base,
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { number: { contains: q, mode: "insensitive" } }, { supplier: { name: { contains: q, mode: "insensitive" } } }, { internalRef: { contains: q, mode: "insensitive" } }, { category: { name: { contains: q, mode: "insensitive" } } }, { owner: { name: { contains: q, mode: "insensitive" } } }, { items: { some: { OR: [{ description: { contains: q, mode: "insensitive" } }, { itemCode: { contains: q, mode: "insensitive" } }] } } }] } : {}),
    ...(status === "ENDING" ? { status: "ACTIVE", endDate: { lte: soon } } : status ? { status: status as ContractStatus } : {}),
    ...(type ? { typeId: type } : {}),
    ...(owner === "me" ? { OR: [{ ownerId: user.id }, { businessOwnerId: user.id }] } : owner ? { OR: [{ ownerId: owner }, { businessOwnerId: owner }] } : {}),
  };
  const [rows, counts, ending, active, types, company] = await Promise.all([
    db.contract.findMany({ where, include: { supplier: true, type: true, owner: true, businessOwner: true }, orderBy: [{ endDate: "asc" }, { number: "desc" }], take: 300 }),
    db.contract.groupBy({ by: ["status"], where: base, _count: true }),
    db.contract.count({ where: { ...base, status: "ACTIVE", endDate: { lte: soon } } }),
    db.contract.findMany({ where: { ...base, status: "ACTIVE" }, select: { annualValue: true, totalValue: true, startDate: true, endDate: true, evergreen: true, currencyCode: true } }),
    getContractTypes(user.tenantId),
    db.company.findFirst({ where: { id: { in: companyIds } }, select: { currencyCode: true } }),
  ]);
  const n = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const ccy = company?.currencyCode ?? "EUR";
  const year = new Date().getUTCFullYear();
  const years = [year, year + 1];
  let missingRate = 0;
  const totals = years.map(() => 0);
  for (const c of active) {
    for (const [i, y] of years.entries()) {
      const v = valueInYear(c, y);
      if (!v) continue;
      const conv = await toCompanyCurrency(v, c.currencyCode, ccy);
      if (conv === null) missingRate++; else totals[i] += conv;
    }
  }
  const card = (label: string, value: number, href: string, cls = "") => (
    <Link href={href} className={`rounded-xl border bg-white p-4 hover:border-blue-300 ${cls || "border-slate-200"}`}>
      <p className="text-2xl font-semibold text-slate-900">{value}</p><p className="text-sm text-slate-600">{label}</p>
    </Link>
  );
  const manageAll = canManageContracts(user);
  const qs = (s: string) => `/contracts?status=${s}`;
  const owners = new Map(rows.flatMap((r) => [[r.owner.id, r.owner.name], ...(r.businessOwner ? [[r.businessOwner.id, r.businessOwner.name] as const] : [])]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">Contracts</h1>
        <div className="flex gap-2">
          <Link href="/contracts/renewals" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">🔔 Renewal management</Link>
          {canManageContracts(user) && <Link href="/contracts/new" className="rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800">New contract</Link>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-8">
        {card("All contracts", counts.reduce((t, c) => t + c._count, 0), "/contracts", !status ? "border-blue-300" : "")}
        {manageAll && card("Draft", n("DRAFT") + n("REJECTED"), qs("DRAFT"))}
        {manageAll && card("In negotiation", n("NEGOTIATION"), qs("NEGOTIATION"))}
        {manageAll && card("Agreed, to approve", n("AGREED"), qs("AGREED"))}
        {card("In approval", n("PENDING_APPROVAL"), qs("PENDING_APPROVAL"), n("PENDING_APPROVAL") ? "border-amber-300" : "")}
        {card("To sign / signing", n("APPROVED") + n("SIGNING"), qs("APPROVED"))}
        {card("Active", n("ACTIVE"), qs("ACTIVE"))}
        {card("Ending in 90 days", ending, qs("ENDING"), ending ? "border-red-300" : "")}
      </div>
      <div className="flex flex-wrap gap-6 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm">
        <span className="text-slate-600">Signed (active) contract value per year:</span>
        {years.map((y, i) => <span key={y}><b>{y}</b> {formatMoney(totals[i], ccy)}</span>)}
        {missingRate > 0 && <span className="text-xs text-amber-700">Some contracts in other currencies are left out (no exchange rate yet).</span>}
      </div>
      <form className="flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Search name, number, supplier, owner, category, item…" aria-label="Search" className="min-w-56 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
        <select name="type" defaultValue={type} aria-label="Type" className="rounded-md border border-slate-300 px-3 py-2 text-sm"><option value="">All types</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <select name="status" defaultValue={status} aria-label="Status" className="rounded-md border border-slate-300 px-3 py-2 text-sm"><option value="">All statuses</option>{Object.entries(CONTRACT_STATUS_LABEL).filter(([k]) => manageAll || !(PREPARING_STATUSES as readonly string[]).includes(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="ENDING">Ending in 90 days</option></select>
        <select name="owner" defaultValue={owner} aria-label="Owner" className="rounded-md border border-slate-300 px-3 py-2 text-sm"><option value="">All owners</option><option value="me">My contracts</option>{[...owners].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">Filter</button>
      </form>
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>{["No.", "Name", "Type", "Supplier", "Owner", "Business owner", "Value / year", "Ends", "Days left", "Status"].map((h) => <th key={h} className={`whitespace-nowrap px-3 py-3 font-medium ${h === "Value / year" ? "text-right" : ""}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const days = r.endDate ? daysUntil(r.endDate) : null;
              const notice = noticeDeadline(r);
              const noticeDays = notice ? daysUntil(notice) : null;
              const live = r.status === "ACTIVE";
              const badge = days === null ? null : days < 0 ? "bg-slate-100 text-slate-500" : days <= 30 ? "bg-red-50 text-red-700" : days <= 90 ? "bg-amber-50 text-amber-800" : "bg-green-50 text-green-700";
              return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs"><Link href={`/contracts/${r.id}`} className="text-blue-700 hover:underline">{r.number}</Link></td>
                  <td className="px-3 py-2"><Link href={`/contracts/${r.id}`} className="font-medium text-slate-900 hover:underline">{r.name}</Link></td>
                  <td className="px-3 py-2 text-slate-600">{r.type?.name ?? ""}</td>
                  <td className="px-3 py-2">{r.supplier.name}</td>
                  <td className="px-3 py-2">{r.owner.name}</td>
                  <td className="px-3 py-2 text-slate-600">{r.businessOwner?.name ?? ""}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">{Number(r.annualValue) ? formatMoney(r.annualValue, r.currencyCode) : ""}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{r.evergreen ? "Evergreen" : formatDate(r.endDate)}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {live && badge && <span className={`rounded-full px-2 py-0.5 text-xs ${badge}`}>{days! < 0 ? "ended" : `${days}d`}</span>}
                    {live && noticeDays !== null && noticeDays >= 0 && noticeDays <= 60 && r.noticeDays ? <span className="ml-1 block text-xs text-red-700">cancel by {formatDate(notice)}</span> : null}
                  </td>
                  <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${CONTRACT_STATUS_STYLE[r.status]}`}>{CONTRACT_STATUS_LABEL[r.status]}</span></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-500">No contracts found.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
