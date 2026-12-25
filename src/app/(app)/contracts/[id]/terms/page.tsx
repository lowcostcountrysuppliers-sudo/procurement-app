import Link from "next/link";
import { notFound } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { asTermValues, builtInValues, canManageContracts, canViewContracts, termKey, TERM_TYPES } from "@/lib/contracts";
import { saveTerms } from "../../actions";
import { contractTermDefs } from "@/lib/clauses";
import { ContractPreview } from "../../contract-preview";

const ic = "block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600";

export default async function TermsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ i?: string; all?: string; error?: string; msg?: string }> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) notFound();
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId }, include: { template: true, supplier: true, company: true, owner: true, type: true, category: true, paymentTerm: true } });
  if (!c) notFound();
  const latest = await db.contractVersion.findFirst({ where: { contractId: id }, orderBy: { versionNo: "desc" }, select: { text: true } });
  const defs = await contractTermDefs(c, latest?.text);
  const vals = asTermValues(c.terms);
  const canEdit = canManageContracts(user, c.companyId) && ["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status);
  const filled = defs.filter((d) => vals[termKey(d.label)]?.trim()).length;
  const i = Math.min(Math.max(Number(sp.i) || 0, 0), Math.max(defs.length - 1, 0));
  const d = defs[i];
  const field = (def: typeof d, idx: number, autoFocus = false) => {
    const v = vals[termKey(def.label)] ?? "";
    const common = { name: `t_${idx}`, defaultValue: v, "aria-label": def.label, className: ic, disabled: !canEdit, autoFocus };
    if (def.type === "list") return <select {...common}><option value="">Choose…</option>{def.options?.map((o) => <option key={o}>{o}</option>)}</select>;
    if (def.type === "longtext") return <textarea {...common} rows={5} />;
    if (def.type === "date") return <DateInput {...common} />;
    return <input {...common} inputMode={def.type === "number" ? "decimal" : undefined} />;
  };

  return (
    <div className="max-w-6xl space-y-5">
      <Link href={`/contracts/${id}`} className="text-sm text-blue-700 hover:underline">← {c.number} {c.name}</Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Contract variables</h1>
          <p className="text-sm text-slate-600">{c.template ? <>From template <b>{c.template.name}</b>.</> : "No template chosen."} These are the {"{blanks}"} in the clauses (not Terms & Conditions). Required ones must be filled in before approval.</p>
        </div>
        {defs.length > 0 && <Link href={sp.all ? `/contracts/${id}/terms?i=${i}` : `/contracts/${id}/terms?all=1`} className="text-sm text-blue-700 hover:underline">{sp.all ? "Step by step" : "Show all on one page"}</Link>}
      </div>
      {sp.msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{sp.msg}</p>}
      {sp.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {!defs.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">This contract has no terms to fill in. {c.template ? "Its template has no {terms}." : "Create the document from a template that has {terms}, or add them in Settings → Contract types & templates."}</p>}

      {defs.length > 0 && (
        <div>
          <div className="mb-1 flex justify-between text-xs text-slate-600"><span>{filled} of {defs.length} filled in</span><span>{Math.round((filled / defs.length) * 100)}%</span></div>
          <div className="h-2 rounded-full bg-slate-200"><div className="h-2 rounded-full bg-blue-600 transition-all" style={{ width: `${(filled / defs.length) * 100}%` }} /></div>
        </div>
      )}

      {defs.length > 0 && !sp.all && d && (
        <form action={saveTerms} className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="i" value={i} />
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Variable {i + 1} of {defs.length} · {TERM_TYPES[d.type]}{d.required ? " · required" : ""}</p>
            <div className="flex gap-1">{defs.map((x, k) => <Link key={x.label} href={`/contracts/${id}/terms?i=${k}`} title={x.label} className={`h-2.5 w-2.5 rounded-full ${k === i ? "bg-blue-700" : vals[termKey(x.label)]?.trim() ? "bg-blue-300" : x.required ? "bg-yellow-300" : "bg-slate-200"}`} />)}</div>
          </div>
          <label className="mt-3 block">
            <span className="text-lg font-semibold text-slate-900">{d.label}</span>
            <div className="mt-2">{field(d, i, true)}</div>
          </label>
          {d.help && <p className="mt-2 flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600"><span>ℹ️</span>{d.help}</p>}
          {canEdit && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button name="go" value="prev" disabled={i === 0} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-40">← Previous</button>
              {i + 1 < defs.length && <button name="go" value="next" className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Next →</button>}
              <button name="go" value="finish" className={i + 1 < defs.length ? "rounded-lg border border-slate-300 px-4 py-2 text-sm" : "rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"}>Save and finish</button>
            </div>
          )}
        </form>
      )}

      {defs.length > 0 && sp.all && (
        <form action={saveTerms} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="go" value="finish" />
          {defs.map((x, k) => (
            <label key={x.label} className="block text-sm">
              <span className="font-medium text-slate-700">{x.label}{x.required ? " *" : ""}</span>
              <div className="mt-1">{field(x, k)}</div>
              {x.help && <span className="text-xs text-slate-500">{x.help}</span>}
            </label>
          ))}
          {canEdit && <div className="sm:col-span-2"><button className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Save variables</button></div>}
        </form>
      )}

      {c.template && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-900">Preview</h2>
          <ContractPreview body={c.template.body} terms={defs} values={vals} builtIn={builtInValues(c)} termHref={(k) => `/contracts/${id}/terms?i=${k}`} />
        </section>
      )}
    </div>
  );
}
