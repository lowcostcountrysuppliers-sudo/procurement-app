import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildChain } from "@/lib/approvals";
import { basketOf, shopMembership } from "@/lib/catalog";
import { isoDate, today } from "@/lib/dates";
import { shipToOf, usesSalesTax } from "@/lib/tax";
import { forShop, ratesTo } from "@/lib/shop";
import { stopChanging } from "../requests/actions";
import { CatalogHeader, Notice } from "../ui";
import { EmployeeBasket } from "./employee-basket";

export async function BasketForEmployee({ user, msg }: { user: CurrentUser; msg?: string }) {
  const m = shopMembership(user), companyId = m.companyId;
  const [groups, company, changing, last, chain] = await Promise.all([
    basketOf(user, companyId), db.company.findUniqueOrThrow({ where: { id: companyId }, include: { deliveryAddresses: { where: { isActive: true }, orderBy: { name: "asc" } } } }),
    db.purchaseRequest.findFirst({ where: { userId: user.id, status: "DRAFT", inBasket: true } }),
    db.purchaseRequest.findFirst({ where: { userId: user.id, companyId, shipTo: { not: null } }, orderBy: { submittedAt: "desc" }, select: { shipTo: true } }),
    buildChain({ companyId, docType: "PURCHASE_REQUEST", amount: null, categoryIds: [], departmentId: m.departmentId, submitter: { id: user.id, managerId: user.managerId } }),
  ]);
  const manager = chain[0]?.userId ? await db.user.findUnique({ where: { id: chain[0].userId }, select: { name: true } }) : null;
  const lines = groups.flatMap((g) => g.lines.map((l) => ({ id: l.id, qty: l.qty, offer: forShop(l.offer), problem: !l.offer.available || g.supplier.status !== "ACTIVE" ? "No longer available. Please remove it." : !l.price ? "This product has no price. Please remove it." : null })));
  const rates = await ratesTo(company.currencyCode, lines.flatMap((l) => l.offer.currency ?? [])), was = changing?.neededBy && changing.neededBy >= today() ? isoDate(changing.neededBy) : "";
  return (
    <div className="max-w-6xl space-y-5">
      <CatalogHeader user={user} active="basket" intro="Check the quantities, say what it is for, and send it." />
      <Notice msg={msg} />
      {changing && lines.length > 0 && <form action={stopChanging} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"><span>You are changing <b>{changing.number}</b>{changing.comment && <>: “{changing.comment}”</>}</span><button className="font-medium text-blue-700 hover:underline">Send as a new request instead</button></form>}
      {lines.length ? (
        <EmployeeBasket key={changing?.id ?? "new"} lines={lines} rates={rates} currency={company.currencyCode} limit={Number(company.requestDirectLimit)} approver={{ name: manager?.name ?? "the company admin", admin: !manager }} first={manager?.name ?? "the company admin"}
          values={{ purpose: changing?.purpose ?? "", neededBy: was, shipTo: changing?.shipTo ?? last?.shipTo ?? company.defaultShipTo ?? "" }} today={isoDate(today())} addresses={usesSalesTax(company.countryCode) ? company.deliveryAddresses.map((a) => ({ name: a.name, text: shipToOf(a) })) : []} />
      ) : <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-600"><p className="text-base font-medium text-slate-900">Your basket is empty</p><p className="mt-1"><Link href="/catalog/shop" className="text-blue-700 underline">Go to the shop</Link></p></div>}
    </div>
  );
}
