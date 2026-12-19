import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { STATUS_STYLE } from "@/lib/suppliers";
import { SupplierForm } from "../supplier-form";
import { formOptions } from "../form-options";

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.read")) return <p className="text-slate-600">You do not have access to the Supplier Master.</p>;
  const { id } = await params;
  const { saved } = await searchParams;
  const s = await db.supplier.findFirst({ where: { id, tenantId: user.tenantId }, include: { contacts: { orderBy: { createdAt: "asc" } } } });
  if (!s) notFound();

  const { contacts, createdAt, updatedAt, tenantId, ...fields } = s;
  void tenantId;
  const values = Object.fromEntries(Object.entries(fields).map(([k, val]) => [k, val == null ? "" : String(val)])) as Record<string, string>;
  const history = await db.auditLog.findMany({ where: { tenantId: user.tenantId, entityType: "Supplier", entityId: id }, orderBy: { createdAt: "desc" }, take: 10 });

  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/suppliers" className="text-sm text-blue-700 hover:underline">← Supplier Master</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{s.name}</h1>
        <span className="font-mono text-sm text-slate-500">{s.number}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[s.status]}`}>{s.status[0] + s.status.slice(1).toLowerCase()}</span>
      </div>
      {saved && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Supplier saved.</p>}
      <SupplierForm
        key={updatedAt.toISOString()}
        {...await formOptions(user.tenantId, { paymentTermId: s.paymentTermId, categoryId: s.categoryId })}
        supplier={values}
        contacts={contacts.map((c) => ({ name: c.name, role: c.role ?? "", email: c.email ?? "", phone: c.phone ?? "", isPrimary: c.isPrimary }))}
        readOnly={!hasPermission(user, "supplier.manage")}
      />
      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">History</h2>
        <p className="text-slate-500">Created {createdAt.toISOString().slice(0, 10)}</p>
        <ul className="mt-2 divide-y divide-slate-100">
          {history.map((h) => (
            <li key={h.id} className="flex justify-between py-2">
              <span className="text-slate-700">{h.action.replace("supplier.", "")}</span>
              <span className="text-slate-500">{h.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
