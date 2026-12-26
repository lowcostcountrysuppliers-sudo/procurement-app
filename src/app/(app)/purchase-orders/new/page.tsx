import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { PoForm } from "../po-form";
import { poFormData } from "../form-data";

export default async function NewPoPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "po.manage")) return <p className="text-slate-600">You do not have permission to create purchase orders.</p>;
  const data = await poFormData(user);
  const company = data.companies[0];
  if (!data.suppliers.length) {
    return <p className="text-slate-600">Add a supplier first in the <Link href="/suppliers/new" className="text-blue-700 underline">Supplier Master</Link>.</p>;
  }
  const { supplier } = await searchParams;
  const s = data.suppliers.find((x) => x.id === supplier);
  const header: Record<string, string> = {
    companyId: company.id, currencyCode: s?.currencyCode || company.currencyCode, orderDate: new Date().toISOString().slice(0, 10),
    shipTo: company.defaultShipTo, deliveryAddressId: company.addresses?.find((a) => a.text === company.defaultShipTo)?.id ?? "", supplierId: s?.id ?? "", paymentTermId: s?.paymentTermId ?? "", incoterm: s?.incoterm ?? "",
    incotermPlace: s?.incotermPlace ?? "", termsTemplateId: s?.termsTemplateId || (data.termsTemplates.find((t) => t.companyId === company.id && t.isDefault)?.id ?? ""),
    departmentId: user.memberships.find((m) => m.companyId === company.id && m.departmentId)?.departmentId ?? "", termsText: "", freightBy: "", quoteNo: "", quoteDate: "", ackDueDate: "", projectNo: "", buyerPhone: "", notes: "", internalNotes: "",
  };
  return (
    <div className="max-w-5xl space-y-4">
      <Link href="/purchase-orders" className="text-sm text-blue-700 hover:underline">← Purchase orders</Link>
      <h1 className="text-2xl font-semibold text-slate-900">New purchase order</h1>
      <PoForm {...data} header={header} lines={[]} />
    </div>
  );
}
