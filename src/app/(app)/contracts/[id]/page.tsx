import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeStep, canDecide, latestRound } from "@/lib/approvals";
import { canManageContracts, canViewContracts, CONTRACT_STATUS_LABEL, CONTRACT_STATUS_STYLE, noticeDeadline } from "@/lib/contracts";
import { APP_URL } from "@/lib/email";
import { formatDate, formatMoney } from "@/lib/po";
import { contractAction } from "../actions";
import { CopyButton } from "../../purchase-orders/[id]/copy-button";

const btn = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
const primary = "rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800";
const ic = "rounded-md border border-slate-300 px-2 py-1.5 text-sm";

function Op({ id, op, label, cls = btn }: { id: string; op: string; label: string; cls?: string }) {
  return (
    <form action={contractAction} className="inline">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} />
      <button className={cls}>{label}</button>
    </form>
  );
}

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) return <p className="text-slate-600">You do not have access to contracts.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.contract.findFirst({
    where: { id, tenantId: user.tenantId },
    include: {
      supplier: true, type: true, category: true, owner: true, businessOwner: true, department: true, parent: true,
      children: { select: { id: true, number: true, name: true, status: true } },
      versions: { orderBy: { versionNo: "desc" }, select: { id: true, versionNo: true, source: true, fileName: true, size: true, note: true, byName: true, createdAt: true, text: true } },
      shares: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!c) notFound();
  const manage = canManageContracts(user, c.companyId);
  const [tasks, templates, history] = await Promise.all([
    latestRound("CONTRACT", id),
    db.contractTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    db.auditLog.findMany({ where: { tenantId: user.tenantId, entityType: "Contract", entityId: id }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const active = activeStep(tasks);
  const decide = c.status === "PENDING_APPROVAL" && active.some((t) => canDecide(user, t));
  const deciders = await db.user.findMany({ where: { id: { in: tasks.map((t) => t.decidedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const notice = noticeDeadline(c);
  const open = !["ENDED", "TERMINATED"].includes(c.status);
  const editable = ["DRAFT", "REJECTED", "NEGOTIATION", "APPROVED", "ACTIVE"].includes(c.status);
  const fact = (label: string, value: React.ReactNode) => <div><dt className="text-xs text-slate-500">{label}</dt><dd className="text-slate-900">{value || "—"}</dd></div>;

  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/contracts" className="text-sm text-blue-700 hover:underline">← Contracts</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{c.name}</h1>
        <span className="font-mono text-sm text-slate-500">{c.number}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CONTRACT_STATUS_STYLE[c.status]}`}>{CONTRACT_STATUS_LABEL[c.status]}</span>
      </div>
      {sp.msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{sp.msg}</p>}
      {sp.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {c.status === "REJECTED" && c.rejectedReason && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">Rejected: {c.rejectedReason}</p>}

      <div className="flex flex-wrap gap-2">
        {manage && editable && <Link href={`/contracts/${id}/edit`} className={btn}>Edit details</Link>}
        {manage && ["DRAFT", "REJECTED", "NEGOTIATION"].includes(c.status) && <Op id={id} op="submit" label="Submit for approval" cls={primary} />}
        {decide && <Op id={id} op="approve" label="Approve" cls="rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white hover:bg-green-800" />}
        {manage && c.status === "PENDING_APPROVAL" && <Op id={id} op="withdraw" label="Withdraw to draft" />}
        {manage && c.status === "ACTIVE" && <Op id={id} op="end" label="Mark as ended" />}
        {manage && open && !["DRAFT"].includes(c.status) && <Op id={id} op="terminate" label="Terminate" cls="rounded-md px-3 py-2 text-sm text-red-600 hover:bg-red-50" />}
        {manage && !open && <Op id={id} op="reopen" label="Reopen" />}
        {manage && <Link href={`/contracts/new?parent=${id}`} className={btn}>+ Sub-contract</Link>}
      </div>

      {decide && (
        <form action={contractAction} className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
          <input type="hidden" name="id" value={id} />
          <input name="reason" placeholder="Comment (required to reject)" aria-label="Comment" className={`${ic} flex-1 bg-white`} />
          <button name="op" value="reject" className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-red-700 hover:bg-red-50">Reject</button>
          <button name="op" value="approve" className="rounded-md border border-green-300 bg-white px-3 py-1.5 text-green-700 hover:bg-green-50">Approve with comment</button>
        </form>
      )}

      {manage && c.status === "APPROVED" && (
        <form action={contractAction} className="flex flex-wrap items-end gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="activate" />
          <p className="w-full font-medium text-blue-900">Approved. When both sides have signed, mark it as active.</p>
          <label className="text-xs text-slate-600">Signed on<input type="date" name="signedAt" defaultValue={formatDate(new Date())} className={`${ic} mt-1 block bg-white`} /></label>
          <label className="text-xs text-slate-600">Signed copy (optional)<input type="file" name="file" accept=".pdf,.docx" className="mt-1 block text-sm" /></label>
          <button className={primary}>Mark as signed and active</button>
        </form>
      )}

      <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 text-sm sm:grid-cols-4">
        {fact("Supplier", <Link href={`/suppliers/${c.supplierId}`} className="text-blue-700 hover:underline">{c.supplier.name}</Link>)}
        {fact("Type", c.type?.name)}
        {fact("Category", c.category ? `${c.category.code} ${c.category.name}` : null)}
        {fact("Internal ref.", c.internalRef)}
        {fact("Contract owner", c.owner.name)}
        {fact("Business owner", c.businessOwner?.name)}
        {fact("Department", c.department?.name)}
        {fact("Part of", c.parent ? <Link href={`/contracts/${c.parent.id}`} className="text-blue-700 hover:underline">{c.parent.number} {c.parent.name}</Link> : null)}
        {fact("Annual value", Number(c.annualValue) ? formatMoney(c.annualValue, c.currencyCode) : null)}
        {fact("Total value", Number(c.totalValue) ? formatMoney(c.totalValue, c.currencyCode) : null)}
        {fact("Start", formatDate(c.startDate))}
        {fact("End", c.evergreen ? "Evergreen (no end date)" : formatDate(c.endDate))}
        {fact("Notice period", c.noticeDays != null ? `${c.noticeDays} days` : null)}
        {fact("Last day to cancel", notice && c.noticeDays ? <b className="text-red-700">{formatDate(notice)}</b> : null)}
        {fact("Renews automatically", c.autoRenew ? "Yes, by one year" : "No")}
        {fact("Signed", formatDate(c.signedAt))}
        {c.description && <div className="sm:col-span-4">{fact("Description", <span className="whitespace-pre-wrap">{c.description}</span>)}</div>}
      </section>

      {tasks.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-slate-900">Approval steps</h2>
          {decide && <p className="text-xs font-medium text-amber-700">{active[0]?.stepNo === Math.max(...tasks.map((t) => t.stepNo)) ? "You are the last approver: your approval completes it." : `Your approval moves it to step ${(active[0]?.stepNo ?? 0) + 1}.`}</p>}
          <ol className="mt-2 space-y-1.5">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                <span className="w-14 text-slate-500">Step {t.stepNo}</span>
                <span className="text-slate-800">{t.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${t.status === "APPROVED" ? "bg-green-50 text-green-700" : t.status === "REJECTED" ? "bg-red-50 text-red-700" : t.status === "SKIPPED" ? "bg-slate-100 text-slate-400" : active.includes(t) ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
                  {t.status === "PENDING" ? (active.includes(t) ? "Waiting now" : "Later") : t.status[0] + t.status.slice(1).toLowerCase()}
                </span>
                {t.decidedAt && <span className="text-xs text-slate-500">{deciders.find((d) => d.id === t.decidedById)?.name}, {formatDate(t.decidedAt)}{t.comment && `: "${t.comment}"`}</span>}
              </li>
            ))}
          </ol>
          {tasks.some((t) => t.label.startsWith("Any approver")) && hasPermission(user, "admin.settings") && (
            <p className="mt-2 text-xs text-slate-500">No contract approval rule matched. Add rules (for example a Legal step) in <Link href="/settings/approvals?type=CONTRACT" className="text-blue-700 hover:underline">Settings → Approval workflows → Contracts</Link>.</p>
          )}
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">Versions</h2>
        {c.versions.length ? (
          <table className="w-full text-left">
            <tbody className="divide-y divide-slate-100">
              {c.versions.map((v, i) => {
                const prev = c.versions.slice(i + 1).find((x) => x.text);
                return (
                  <tr key={v.id}>
                    <td className="py-2 pr-3 font-medium">v{v.versionNo}</td>
                    <td className="py-2 pr-3"><a href={`/contracts/${id}/versions/${v.versionNo}`} className="text-blue-700 hover:underline">{v.fileName ?? "Word document (from template)"}</a></td>
                    <td className="py-2 pr-3 text-slate-600">{v.byName}{v.note ? ` · ${v.note}` : ""}</td>
                    <td className="py-2 pr-3 text-slate-500">{formatDate(v.createdAt)}</td>
                    <td className="py-2 text-right">{v.text && prev ? <Link href={`/contracts/${id}/compare?a=${prev.versionNo}&b=${v.versionNo}`} className="text-blue-700 hover:underline">Compare with v{prev.versionNo}</Link> : !v.text ? <span className="text-xs text-slate-400">PDF: no compare</span> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="text-slate-500">No document yet. Create the first draft from a template or upload a file.</p>}
        {manage && open && c.status !== "PENDING_APPROVAL" && (
          <div className="flex flex-wrap gap-4 border-t border-slate-100 pt-3">
            <form action={contractAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="upload" />
              <input type="file" name="file" accept=".docx,.pdf,.txt" required aria-label="Version file" className="text-sm file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" />
              <input name="note" placeholder="Note (optional)" aria-label="Version note" className={ic} />
              <button className={btn}>Upload new version</button>
            </form>
            {templates.length > 0 && (
              <form action={contractAction} className="flex items-center gap-2">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="from_template" />
                <select name="templateId" aria-label="Template" className={ic}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
                <button className={btn}>Create from template</button>
              </form>
            )}
          </div>
        )}
        {manage && !templates.length && hasPermission(user, "admin.settings") && <p className="text-xs text-slate-500">Tip: add templates in <Link href="/settings/contract-types" className="text-blue-700 hover:underline">Settings → Contract types & templates</Link>.</p>}
      </section>

      {manage && (open || c.shares.length > 0) && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-slate-900">Send to supplier or Legal for review</h2>
          <p className="text-slate-600">They get a link (no login) to download the latest version and upload their edited Word file. You are emailed when they upload, and can then compare the changes.</p>
          {open && !["ACTIVE", "PENDING_APPROVAL"].includes(c.status) && (
            <form action={contractAction} className="grid gap-2 sm:grid-cols-4">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="share" />
              <select name="role" aria-label="Send to" className={ic}><option value="supplier">Supplier</option><option value="legal">Legal</option></select>
              <input name="name" placeholder="Name" aria-label="Recipient name" defaultValue="" className={ic} />
              <input name="email" type="email" required placeholder="Email" aria-label="Recipient email" defaultValue={c.supplier.email ?? ""} className={ic} />
              <button className={primary}>Send link</button>
              <textarea name="message" rows={2} placeholder="Message (optional)" aria-label="Message" className={`${ic} sm:col-span-4`} />
            </form>
          )}
          {c.shares.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {c.shares.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="w-16 font-medium">{s.role === "legal" ? "Legal" : "Supplier"}</span>
                  <span className="text-slate-700">{s.recipientName ? `${s.recipientName}, ` : ""}{s.recipientEmail}</span>
                  <span className="text-xs text-slate-500">{formatDate(s.createdAt)}</span>
                  {s.revokedAt ? <span className="text-xs text-slate-400">switched off</span> : (
                    <span className="ml-auto flex items-center gap-2">
                      <CopyButton text={`${APP_URL}/share/c/${s.token}`} />
                      <form action={contractAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="revoke_share" /><input type="hidden" name="shareId" value={s.id} /><button className="text-xs text-red-600 hover:underline">Switch off</button></form>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {c.children.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-slate-900">Sub-contracts</h2>
          <ul className="mt-1">{c.children.map((k) => <li key={k.id} className="py-1"><Link href={`/contracts/${k.id}`} className="text-blue-700 hover:underline">{k.number} {k.name}</Link> <span className="text-xs text-slate-500">{CONTRACT_STATUS_LABEL[k.status]}</span></li>)}</ul>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">History</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {history.map((h) => (
            <li key={h.id} className="flex justify-between py-1.5">
              <span className="text-slate-700">{h.action.replace("contract.", "").replace(/_/g, " ")}</span>
              <span className="text-slate-500">{h.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
