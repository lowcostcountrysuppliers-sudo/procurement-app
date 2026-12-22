import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canManageContracts } from "@/lib/contracts";
import { db } from "@/lib/db";
import { ContractForm } from "../contract-form";
import { contractFormData } from "../form-data";

export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ parent?: string }> }) {
  const user = await requireUser();
  if (!canManageContracts(user)) return <p className="text-slate-600">You cannot create contracts.</p>;
  const { parent } = await searchParams;
  const companyId = user.memberships.find((m) => canManageContracts(user, m.companyId))!.companyId;
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  const p = parent ? await db.contract.findFirst({ where: { id: parent, tenantId: user.tenantId } }) : null;
  const values: Record<string, string> = {
    companyId, ownerId: user.id, currencyCode: company.currencyCode, evergreen: "false", autoRenew: "false",
    ...(p ? { parentId: p.id, supplierId: p.supplierId, categoryId: p.categoryId ?? "", currencyCode: p.currencyCode } : {}),
  };
  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/contracts" className="text-sm text-blue-700 hover:underline">← Contracts</Link>
      <h1 className="text-2xl font-semibold text-slate-900">New contract</h1>
      <ContractForm {...await contractFormData(user, values)} />
    </div>
  );
}
