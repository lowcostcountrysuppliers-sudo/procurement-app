import Link from "next/link";
import { notFound } from "next/navigation";
import { canOpenSuppliers, requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { STATUS_STYLE } from "@/lib/suppliers";
import { SupplierForm } from "../supplier-form";
import { formOptions } from "../form-options";
import { changeSupplierStatus } from "../actions";
import { canManageEvaluations } from "@/lib/evaluations";
import { SupplierEvaluations } from "./evaluations";
import { formatDate, formatMoment } from "@/lib/dates";
import { moduleOn } from "@/lib/modules";

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; msg?: string; error?: string }> }) {
  const user = await requireUser();
  if (!canOpenSuppliers(user)) return <p className="text-slate-600">You do not have access to the Supplier Master.</p>;
  const { id } = await params;
  const { saved, msg, error } = await searchParams;
  const manage = hasPermission(user, "supplier.manage");
  const op = (o: string, label: string, cls: string, title: string) => (
    <form action={changeSupplierStatus} className="inline">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={o} />
      <button className={`rounded-md px-3 py-1.5 text-sm ${cls}`} title={title}>{label}</button>
    </form>
  );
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
        {manage && (
          <div className="ml-auto flex flex-wrap gap-2">
            {s.status === "ACTIVE" || s.status === "DRAFT" ? (
              <>
                {moduleOn(user.tenant, "catalog") && (s.isPreferred ? op("unprefer", "★ Preferred (remove)", "border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100", "Employees no longer see this supplier's products first") : op("prefer", "☆ Mark as preferred", "border border-slate-300 hover:bg-slate-50", "In the catalog, employees see this supplier's products first"))}
                {op("archive", "Deactivate", "border border-slate-300 hover:bg-slate-50", "Hide from new POs; keeps all history")}
                {op("block", "Block", "border border-amber-300 text-amber-700 hover:bg-amber-50", "For suppliers you must not buy from")}
              </>
            ) : op("activate", "Reactivate", "border border-green-300 text-green-700 hover:bg-green-50", "Make the supplier usable again")}
            {op("delete", "Delete", "text-red-600 hover:bg-red-50", "Only possible if no PO uses this supplier")}
          </div>
        )}
      </div>
      {saved && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Supplier saved.</p>}
      {msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{msg}</p>}
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {canManageEvaluations(user) && <SupplierEvaluations user={user} supplier={s} />}
      <SupplierForm
        key={updatedAt.toISOString()}
        {...await formOptions(user.tenantId, { paymentTermId: s.paymentTermId, categoryId: s.categoryId })}
        supplier={values}
        contacts={contacts.map((c) => ({ name: c.name, role: c.role ?? "", email: c.email ?? "", phone: c.phone ?? "", isPrimary: c.isPrimary }))}
        readOnly={!manage}
      />
      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">History</h2>
        <p className="text-slate-500">Created {formatDate(createdAt)}</p>
        <ul className="mt-2 divide-y divide-slate-100">
          {history.map((h) => (
            <li key={h.id} className="flex justify-between py-2">
              <span className="text-slate-700">{h.action.replace("supplier.", "")}</span>
              <span className="text-slate-500">{formatMoment(h.createdAt)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
