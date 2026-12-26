import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { isoDate } from "@/lib/po";
import { PoForm } from "../../po-form";
import { loadOffers } from "@/lib/catalog";
import { poFormData } from "../../form-data";

export default async function EditPoPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const po = await db.purchaseOrder.findFirst({ where: { id, tenantId: user.tenantId }, include: { lines: { orderBy: { lineNo: "asc" } } } });
  if (!po) notFound();
  if (!hasPermission(user, "po.manage", po.companyId)) return <p className="text-slate-600">You do not have permission to edit this PO.</p>;
  if (po.status !== "DRAFT" && po.status !== "REJECTED") redirect(`/purchase-orders/${id}`);
  const data = await poFormData(user, { deliveryAddressId: po.deliveryAddressId, paymentTermId: po.paymentTermId, glAccountIds: po.lines.flatMap((l) => l.glAccountId ?? []), costCentreIds: po.lines.flatMap((l) => l.costCentreId ?? []) });
  const str = (v: unknown) => (v == null ? "" : v instanceof Date ? isoDate(v) : String(v));
  const header = Object.fromEntries(
    ["id", "companyId", "supplierId", "currencyCode", "orderDate", "quoteNo", "quoteDate", "ackDueDate", "shipTo", "deliveryAddressId", "incoterm", "incotermPlace",
      "freightBy", "paymentTermId", "termsTemplateId", "termsText", "buyerPhone", "projectNo", "departmentId", "notes", "internalNotes"].map((k) => [k, str(po[k as keyof typeof po])]),
  );
  if (!data.suppliers.some((s) => s.id === po.supplierId)) header.supplierId = "";
  const lines = po.lines.map((l) => ({
    lineNo: String(l.lineNo), itemNo: str(l.itemNo), itemRevision: str(l.itemRevision), description: l.description, supplierPartNo: str(l.supplierPartNo),
    categoryId: str(l.categoryId), drawingRefs: str(l.drawingRefs), material: str(l.material), quantity: String(Number(l.quantity)), uom: l.uom,
    unitPrice: String(Number(l.unitPrice)), taxCodeId: str(l.taxCodeId), unitWeightKg: l.unitWeightKg == null ? "" : String(Number(l.unitWeightKg)),
    dueDate: str(l.dueDate), projectNo: str(l.projectNo), glAccountId: str(l.glAccountId), costCentreId: str(l.costCentreId), catalogItemId: str(l.catalogItemId),
  }));
  const offers = await loadOffers(user.tenantId, po.companyId, [...new Set(po.lines.flatMap((l) => l.catalogItemId ?? []))]);
  return (
    <div className="max-w-5xl space-y-4">
      <Link href={`/purchase-orders/${id}`} className="text-sm text-blue-700 hover:underline">← {po.number}</Link>
      <h1 className="text-2xl font-semibold text-slate-900">Edit {po.number}{po.version > 1 && ` (version ${po.version})`}</h1>
      <PoForm {...data} header={header} lines={lines} offers={offers} />
    </div>
  );
}
