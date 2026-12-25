import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeStep, latestRoundsFor } from "@/lib/approvals";
import { canShop, canUseCatalog, catalogCompanies } from "@/lib/catalog";
import { formatDate, formatMoney } from "@/lib/po";
import { progress, REQUEST_INCLUDE } from "@/lib/requests";
import { SubmitButton } from "@/components/submit-button";
import { requestAction } from "./actions";
import { CatalogHeader, Notice, secondary } from "../ui";
import { Steps, Tag } from "./parts";
import type { Prisma } from "@/generated/prisma/client";

const PAGE = 25;
const SHOW: Record<string, { label: string; where: Prisma.PurchaseRequestWhereInput }> = {
  "": { label: "All", where: {} },
  questions: { label: "Questions to answer", where: { status: "ASKED" } },
  order: { label: "To order", where: { status: "APPROVED", pos: { some: { status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"] } } } } },
  waiting: { label: "Waiting for the manager", where: { status: "IN_APPROVAL" } },
};

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; show?: string; page?: string }> }) {
  const user = await requireUser();
  if (!canShop(user)) redirect("/dashboard");
  const sp = await searchParams, buyer = canUseCatalog(user), show = buyer && sp.show && SHOW[sp.show] ? sp.show : "";
  // Buyers see what was sent to the company; everyone else sees their own requests.
  const scope: Prisma.PurchaseRequestWhereInput = buyer ? { tenantId: user.tenantId, companyId: { in: catalogCompanies(user).map((c) => c.id) }, OR: [{ status: { not: "DRAFT" } }, { userId: user.id }] } : { tenantId: user.tenantId, userId: user.id };
  const where = { AND: [scope, SHOW[show].where] }, total = await db.purchaseRequest.count({ where }), pages = Math.max(1, Math.ceil(total / PAGE)), page = Math.min(pages, Math.max(1, Math.floor(Number(sp.page)) || 1));
  const rows = await db.purchaseRequest.findMany({ where, include: REQUEST_INCLUDE, orderBy: [{ submittedAt: "desc" }, { id: "asc" }], skip: (page - 1) * PAGE, take: PAGE });
  const rounds = await latestRoundsFor(rows.filter((r) => r.status === "IN_APPROVAL").map((r) => ({ docType: "PURCHASE_REQUEST" as const, docId: r.id })));
  const people = new Map((await db.user.findMany({ where: { id: { in: [...[...rounds.values()].flatMap((ts) => ts.flatMap((t) => t.userId ?? [])), ...rows.flatMap((r) => r.commentById ?? [])] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const waiting = (id: string) => { const t = activeStep(rounds.get(id) ?? [])[0]; return t ? (t.userId && people.get(t.userId)) || "the company admin" : undefined; };
  const link = (p: Record<string, string>) => { const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v)); return `/catalog/requests${q.size ? `?${q}` : ""}`; };
  return (
    <div className="max-w-5xl space-y-5">
      <CatalogHeader user={user} active="requests" intro={buyer ? "What employees asked for in the shop. After the manager's approval, the draft POs are ready for you." : "What you asked for, and where it is now."}>{!buyer && <Link href="/catalog/ask" className={secondary}>Ask the buyer</Link>}</CatalogHeader>
      <Notice msg={sp.msg} error={sp.error} />
      {buyer && <nav className="flex flex-wrap gap-2 text-sm">{Object.entries(SHOW).map(([k, v]) => <Link key={k} href={link({ show: k })} aria-current={k === show ? "page" : undefined} className={`rounded-full border px-3 py-1.5 ${k === show ? "border-blue-700 bg-blue-50 font-semibold text-blue-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{v.label}</Link>)}</nav>}
      <ul className="space-y-4">
        {rows.map((r) => {
          const p = progress(r, waiting(r.id)), question = r.status === "ASKED" || r.status === "ANSWERED", mine = r.userId === user.id;
          return (
            <li key={r.id} className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-60"><Link href={`/catalog/requests/${r.id}`} className="line-clamp-2 text-base font-semibold text-slate-900 hover:underline">{r.purpose}</Link>
                  <p className="mt-0.5 text-slate-500">{r.number}{!mine && ` · ${r.user.name}`} · {question ? "question" : `${r.lines.length} product${r.lines.length === 1 ? "" : "s"}`} · sent {formatDate(r.submittedAt)}</p></div>
                <span className="flex items-center gap-3"><Tag p={p} />{r.total !== null && <b className="tabular-nums text-slate-900">{formatMoney(r.total, r.currencyCode)}</b>}</span>
              </div>
              <Steps p={p} />
              {r.comment && ["DRAFT", "REJECTED", "ANSWERED"].includes(r.status) && <p className="mt-3 whitespace-pre-line rounded-xl bg-orange-50 px-3 py-2.5 text-slate-800">{(r.commentById && people.get(r.commentById)) ?? "Comment"}: “{r.comment}”</p>}
              {mine && !question && (r.status === "DRAFT" || r.status === "APPROVED" || r.status === "REJECTED") && (
                <form action={requestAction} className="mt-3"><input type="hidden" name="id" value={r.id} />
                  {r.status === "DRAFT" ? !buyer && <SubmitButton name="op" value="change" className={secondary}>Change and send again</SubmitButton> : <SubmitButton name="op" value="again" className={secondary}>Order the same again</SubmitButton>}</form>
              )}
            </li>
          );
        })}
        {!rows.length && <li className="rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600">{buyer ? "No requests here." : <>You have not sent a request yet. <Link href="/catalog/shop" className="text-blue-700 underline">Go to the shop</Link></>}</li>}
      </ul>
      {pages > 1 && <div className="flex items-center justify-end gap-3 text-sm">{page > 1 && <Link href={link({ show, page: String(page - 1) })} className="text-blue-700 hover:underline">Previous</Link>}<span className="text-slate-600">Page {page} of {pages}</span>{page < pages && <Link href={link({ show, page: String(page + 1) })} className="text-blue-700 hover:underline">Next</Link>}</div>}
    </div>
  );
}
