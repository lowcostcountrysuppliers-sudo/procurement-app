import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canManageContracts } from "@/lib/contracts";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/po";
import { ContractForm } from "../../contract-form";
import { contractFormData } from "../../form-data";

export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!c) notFound();
  if (!canManageContracts(user, c.companyId)) return <p className="text-slate-600">You cannot change contracts.</p>;
  const values: Record<string, string> = {
    id: c.id, companyId: c.companyId, name: c.name, typeId: c.typeId ?? "", supplierId: c.supplierId, categoryId: c.categoryId ?? "",
    ownerId: c.ownerId, businessOwnerId: c.businessOwnerId ?? "", departmentId: c.departmentId ?? "", parentId: c.parentId ?? "",
    internalRef: c.internalRef ?? "", description: c.description ?? "", currencyCode: c.currencyCode,
    totalValue: Number(c.totalValue) ? String(Number(c.totalValue)) : "", annualValue: Number(c.annualValue) ? String(Number(c.annualValue)) : "",
    startDate: formatDate(c.startDate), endDate: formatDate(c.endDate), noticeDays: c.noticeDays == null ? "" : String(c.noticeDays),
    evergreen: String(c.evergreen), autoRenew: String(c.autoRenew),
    paymentTermId: c.paymentTermId ?? "", incoterm: c.incoterm ?? "", incotermPlace: c.incotermPlace ?? "",
  };
  return (
    <div className="max-w-4xl space-y-4">
      <Link href={`/contracts/${id}`} className="text-sm text-blue-700 hover:underline">← {c.number}</Link>
      <h1 className="text-2xl font-semibold text-slate-900">Edit {c.number}</h1>
      {["AGREED", "APPROVED"].includes(c.status) && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Both sides already agreed this contract{c.status === "APPROVED" ? " and it is approved" : ""}. If you save changes, it goes back to negotiation and must be agreed{c.status === "APPROVED" ? " and approved" : ""} again.</p>}
      <ContractForm {...await contractFormData(user, values, id)} />
    </div>
  );
}
