import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import { canDecide, latestRound, otherDeciders, type ChainStep } from "@/lib/approvals";
import { draftPoMaker, loadOffers } from "@/lib/catalog";
import { priceAt } from "@/lib/catalog-shared";
import { formatDate, formatMoney, round2 } from "@/lib/po";
import type { ApprovalDocType, Prisma } from "@/generated/prisma/client";

export const REQUEST_INCLUDE = {
  user: { select: { id: true, name: true, managerId: true } }, company: { select: { id: true, name: true, currencyCode: true } }, lines: { orderBy: { lineNo: "asc" } },
  pos: { orderBy: { number: "asc" }, select: { id: true, number: true, status: true, supplierId: true, currencyCode: true, netTotal: true, sentAt: true, ackAt: true, supplier: { select: { name: true } }, lines: { select: { deliveredOn: true } } } },
} satisfies Prisma.PurchaseRequestInclude;
export type RequestRow = Prisma.PurchaseRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

export const lineSum = (l: { quantity: unknown; unitPrice: unknown }) => round2(Number(l.quantity) * Number(l.unitPrice));
export const isBuyerOf = (u: CurrentUser, companyId: string) => hasPermission(u, "po.manage", companyId);

// The employee, the people who approve it, and the buyers. A request that is being changed is the employee's own.
export async function canSeeRequest(user: CurrentUser, r: { id: string; userId: string; companyId: string; status: string }) {
  if (r.userId === user.id) return true;
  if (r.status === "DRAFT") return false;
  if (isBuyerOf(user, r.companyId)) return true;
  return (await latestRound("PURCHASE_REQUEST", r.id)).some((t) => canDecide(user, t));
}

type Pos = RequestRow["pos"];
const isSent = (p: Pos[number]) => ["SENT", "ACKNOWLEDGED", "CLOSED"].includes(p.status);
const isConfirmed = (p: Pos[number]) => ["ACKNOWLEDGED", "CLOSED"].includes(p.status);
const last = (dates: (Date | null)[]) => dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);
const short = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// Where a request is now, in the words of the employee.
export function progress(r: RequestRow, waitingFor?: string) {
  const live = r.pos.filter((p) => p.status !== "CANCELLED"), sent = live.filter(isSent), confirmed = live.filter(isConfirmed);
  const allSent = live.length > 0 && sent.length === live.length, allConfirmed = live.length > 0 && confirmed.length === live.length;
  const delivered = live.length > 0 && live.every((p) => p.status === "CLOSED" || (p.lines.length > 0 && p.lines.every((l) => l.deliveredOn)));
  const approved = r.status === "APPROVED";
  const [tag, tone] = r.status === "DRAFT" ? (r.comment ? ["Sent back", "red"] : ["Not sent", "grey"]) : r.status === "IN_APPROVAL" ? [`Waiting for ${waitingFor ?? "approval"}`, "amber"] : r.status === "REJECTED" ? ["Rejected", "red"]
    : r.status === "ASKED" ? ["Waiting for the buyer", "amber"] : r.status === "ANSWERED" ? ["Answered", "green"]
    : r.pos.length > 0 && !live.length ? ["Cancelled by the buyer", "red"] : delivered ? ["Delivered", "green"] : allConfirmed ? ["On its way", "blue"] : allSent ? ["Ordered", "blue"] : sent.length ? ["Partly ordered", "blue"] : ["The buyer is ordering", "blue"];
  const ordered = last(sent.map((p) => p.sentAt)), ack = last(confirmed.map((p) => p.ackAt));
  const steps = [
    { label: `Sent ${short(r.submittedAt)}`, done: true },
    { label: approved ? (r.autoApproved ? "No approval needed" : `Approved ${short(r.approvedAt!)}`) : "Manager", done: approved },
    { label: allSent && ordered ? `Ordered ${short(ordered)}` : "Ordered", done: allSent },
    { label: allConfirmed && ack ? `Confirmed ${short(ack)}` : "Supplier confirmed", done: allConfirmed },
  ];
  return { tag, tone, steps: ["IN_APPROVAL", "APPROVED"].includes(r.status) && !(r.pos.length > 0 && !live.length) ? steps : null };
}

export const PO_FOR_EMPLOYEE: Record<string, string> = {
  DRAFT: "The buyer prepares the order", PENDING_APPROVAL: "The order waits for one more approval", REJECTED: "The buyer corrects the order", APPROVED: "The buyer sends the order soon",
  SENT: "Ordered, waiting for the supplier to confirm", ACKNOWLEDGED: "Confirmed by the supplier", CLOSED: "Finished", CANCELLED: "Cancelled by the buyer",
};
export const poForEmployee = (p: Pos[number]) => `${PO_FOR_EMPLOYEE[p.status]}${p.status === "SENT" && p.sentAt ? ` (sent ${formatDate(p.sentAt)})` : p.status === "ACKNOWLEDGED" && p.ackAt ? ` on ${formatDate(p.ackAt)}` : ""}`;

// People who order for a company. Company admins only when nobody has the Buyer role.
export async function buyersOf(companyId: string) {
  const all = await db.membership.findMany({ where: { companyId, user: { isActive: true }, role: { permissions: { has: "po.manage" } } }, orderBy: { user: { createdAt: "asc" } }, select: { role: { select: { key: true } }, user: { select: { id: true, name: true, email: true } } } });
  const buyers = all.filter((m) => m.role.key !== "admin");
  return (buyers.length ? buyers : all).map((m) => m.user);
}

// Who gets the draft PO: the person who ordered from this supplier last, otherwise the one who uploaded its price list, otherwise the first buyer.
async function buyerFor(companyId: string, supplierId: string, buyers: { id: string }[]) {
  const ids = buyers.map((b) => b.id);
  const po = await db.purchaseOrder.findFirst({ where: { companyId, supplierId, buyerId: { in: ids } }, orderBy: { createdAt: "desc" }, select: { buyerId: true } });
  const list = po ? null : await db.catalogImport.findFirst({ where: { supplierId, status: "SAVED", createdById: { in: ids } }, orderBy: { savedAt: "desc" }, select: { createdById: true } });
  return po?.buyerId ?? list?.createdById ?? ids[0];
}

const groupKey = (l: { supplierId: string; currencyCode: string }) => `${l.supplierId}|${l.currencyCode}`;
// The orders a request becomes: one per supplier and currency.
export const requestGroups = (r: Pick<RequestRow, "lines">) => [...Map.groupBy(r.lines, groupKey).values()].map((lines) => ({ supplierId: lines[0].supplierId, supplierName: lines[0].supplierName, currency: lines[0].currencyCode, lines, net: round2(lines.reduce((a, l) => a + lineSum(l), 0)) }));

// Suppliers of a request that may not receive orders any more.
export async function blockedSuppliers(tenantId: string, r: Pick<RequestRow, "lines">) {
  return (await db.supplier.findMany({ where: { tenantId, id: { in: r.lines.map((l) => l.supplierId) }, status: { not: "ACTIVE" } }, select: { name: true } })).map((s) => s.name);
}

// The last approval is given, or none is needed: the buyers get their draft POs. Returns null when it was already done.
export async function finishRequest(id: string, approvedById: string | null) {
  const r = await db.purchaseRequest.findUniqueOrThrow({ where: { id }, include: REQUEST_INCLUDE });
  const [suppliers, buyers, makePo, offers, items] = await Promise.all([
    db.supplier.findMany({ where: { tenantId: r.tenantId, id: { in: r.lines.map((l) => l.supplierId) } } }), buyersOf(r.companyId), draftPoMaker(r.tenantId, r.companyId),
    loadOffers(r.tenantId, r.companyId, [...new Set(r.lines.flatMap((l) => l.itemId ?? []))]), db.catalogItem.findMany({ where: { id: { in: r.lines.flatMap((l) => l.itemId ?? []) } }, select: { id: true, categoryId: true } }),
  ]);
  const offer = new Map(offers.map((o) => [o.itemId, o])), category = new Map(items.map((i) => [i.id, i.categoryId]));
  const groups = await Promise.all(requestGroups(r).map(async (g) => ({ ...g, supplier: suppliers.find((s) => s.id === g.supplierId)!, buyerId: await buyerFor(r.companyId, g.supplierId, buyers) })));
  const made = await db.$transaction(async (tx) => {
    const mine = await tx.purchaseRequest.updateMany({ where: { id, status: "IN_APPROVAL" }, data: { status: "APPROVED", approvedAt: new Date(), approvedById, autoApproved: !approvedById } });
    if (!mine.count) return null;
    const made: { id: string; number: string; net: number; buyerId: string }[] = [];
    for (const g of groups) {
      const lines = g.lines.map((l) => {
        const o = l.itemId ? offer.get(l.itemId) : undefined, now = o && o.currency === l.currencyCode && o.unit === l.unit ? priceAt(o, Number(l.quantity)) : null;
        return {
          itemNo: l.erpPartNo, supplierPartNo: l.supplierPartNo, description: l.description, uom: l.unit, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), categoryId: (l.itemId && category.get(l.itemId)) || null,
          catalogItemId: o ? l.itemId : null, catalogPrice: now?.price ?? null, catalogContract: now?.contract ?? null, dueDate: r.neededBy,
        };
      });
      made.push({ buyerId: g.buyerId, ...await makePo(tx, { supplier: g.supplier, currency: g.currency, buyerId: g.buyerId, departmentId: r.departmentId, lines, shipTo: r.shipTo, requestId: id, internalNotes: `${r.number} from ${r.user.name}: ${r.purpose}` }) });
    }
    return made;
  }, { timeout: 30_000 });
  for (const po of made ?? []) await audit({ tenantId: r.tenantId, userId: approvedById ?? r.userId, action: "po.created", entityType: "PurchaseOrder", entityId: po.id, details: { number: po.number, net: po.net, from: r.number } });
  return made;
}

// No double approval: the steps of a PO that the approved request already covers are left out, as long as the buyer did not raise the amount.
// What the manager did not decide, for example a Director step for large amounts, stays.
export async function withoutRequestSteps(po: { requestId: string | null; supplierId: string; currencyCode: string; netTotal: unknown; companyId: string }, chain: ChainStep[]) {
  const same = { chain, approvedBy: null as { id: string; name: string } | null, number: "", raised: false };
  if (!po.requestId) return same;
  const r = await db.purchaseRequest.findUnique({ where: { id: po.requestId }, include: { lines: true } });
  if (!r || r.status !== "APPROVED" || !r.approvedById) return same;
  const approved = round2(r.lines.filter((l) => groupKey(l) === groupKey(po)).reduce((a, l) => a + lineSum(l), 0));
  if (Number(po.netTotal) > approved + 0.004) return { ...same, raised: true, number: r.number };
  const by = await db.user.findUnique({ where: { id: r.approvedById }, select: { id: true, name: true, memberships: { where: { companyId: po.companyId }, select: { roleId: true } } } });
  if (!by) return same;
  const manager = await db.role.findFirst({ where: { tenantId: r.tenantId, key: "manager" }, select: { id: true } });
  const covered = (s: ChainStep) => (s.userId ? s.userId === by.id : !s.roleId || s.roleId === manager?.id || by.memberships.some((m) => m.roleId === s.roleId));
  return { chain: chain.filter((s) => !covered(s)), approvedBy: { id: by.id, name: by.name }, number: r.number, raised: false };
}

// ---- Lists for the Approvals page and the dashboard ----

type OpenTask = { docType: ApprovalDocType; docId: string; id: string; companyId: string; roleId: string | null; userId: string | null; stepNo: number; status: string };
export async function pendingRequestDocs(user: CurrentUser, tasks: OpenTask[]) {
  const mine = tasks.filter((t) => t.docType === "PURCHASE_REQUEST");
  const rows = mine.length ? await db.purchaseRequest.findMany({ where: { id: { in: mine.map((t) => t.docId) }, status: "IN_APPROVAL" }, include: { user: { select: { name: true } } }, orderBy: { submittedAt: "asc" } }) : [];
  const keep = await Promise.all(rows.map(async (r) => r.userId !== user.id || (await otherDeciders(mine.find((t) => t.docId === r.id)!, user.id)) === 0));
  return rows.filter((_, i) => keep[i]).map((r) => ({ id: r.id, docType: "PURCHASE_REQUEST" as const, href: `/catalog/requests/${r.id}`, label: r.number, kind: "Request", supplier: r.purpose, by: r.user.name, amount: r.total === null ? "–" : formatMoney(r.total, r.currencyCode), submitted: r.submittedAt }));
}

