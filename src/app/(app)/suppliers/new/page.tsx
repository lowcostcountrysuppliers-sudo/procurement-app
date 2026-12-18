import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { SupplierForm } from "../supplier-form";
import { formOptions } from "../form-options";

export default async function NewSupplierPage() {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.manage")) return <p className="text-slate-600">You do not have permission to add suppliers.</p>;
  const company = user.memberships[0]?.company;
  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/suppliers" className="text-sm text-blue-700 hover:underline">← Supplier Master</Link>
      <h1 className="text-2xl font-semibold text-slate-900">New supplier</h1>
      <SupplierForm {...await formOptions(user.tenantId)} supplier={{ status: "ACTIVE", currencyCode: company?.currencyCode ?? "" }} />
    </div>
  );
}
