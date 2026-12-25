import { formatMoment } from "@/lib/dates";
import { DateInput } from "@/components/date-input";
import { contractTermDefs, getClauses } from "@/lib/clauses";
import { SubmitButton } from "@/components/submit-button";
import type { Prisma } from "@/generated/prisma/client";
import Link from "next/link";
import { notFound } from "next/navigation";
import { canOpenSuppliers, requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeDeciders, activeStep, canDecide, latestRound } from "@/lib/approvals";
import {
  approvalReadiness, clauseTitles, CLAUSE_STATUS, asTermValues, canManageContracts, canViewContracts, canOpenContract, contractVisibleWhere, CONTRACT_STAGES, CONTRACT_STATUS_LABEL, CONTRACT_STATUS_STYLE, daysUntil, noticeDeadline, termKey,
} from "@/lib/contracts";
import { APP_URL } from "@/lib/email";
import { formatDate, formatMoney, isoDate } from "@/lib/po";
import { ApprovalStepper } from "@/components/approval-stepper";
import { contractAction, importItems, saveItem } from "../actions";
import { CopyButton } from "../../purchase-orders/[id]/copy-button";
import { SignaturePanel } from "./signature-panel";

const btn = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
const primary = "rounded-lg bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800";
const ic = "rounded-lg border border-slate-300 px-2 py-1.5 text-sm";
const card = "rounded-2xl border border-slate-200 bg-white p-5";
const MODES: Record<string, string> = { pdf: "PDF, review only", locked: "Locked Word", tracked: "Word, tracked changes", edit: "Editable Word" };

function Op({ id, op, label, cls = btn, hint }: { id: string; op: string; label: string; cls?: string; hint?: string }) {
  return (
    <form action={contractAction} className="inline">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} />
      <SubmitButton className={cls} title={hint}>{label}</SubmitButton>
    </form>
  );
}

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string; tab?: string }> }) {
  const user = await requireUser();
  if (!canOpenContract(user)) return <p className="text-slate-600">You do not have access to contracts.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.contract.findFirst({
    where: { id, tenantId: user.tenantId, AND: [(await contractVisibleWhere(user)) as Prisma.ContractWhereInput] },
    include: {
      supplier: true, type: true, category: true, owner: true, businessOwner: true, department: true, parent: true, template: true, paymentTerm: true, termsTemplate: true,
      children: { select: { id: true, number: true, name: true, status: true } },
      versions: { orderBy: { versionNo: "desc" }, select: { id: true, versionNo: true, source: true, fileName: true, size: true, note: true, byName: true, createdAt: true, text: true } },
      shares: { orderBy: { createdAt: "desc" } },
      items: { orderBy: { sortOrder: "asc" } },
      comments: { orderBy: { createdAt: "desc" } },
      signers: { orderBy: { order: "asc" } },
      clauseReviews: true,
    },
  });
  if (!c) notFound();
  const manage = canManageContracts(user, c.companyId);
  const tcTemplates = await db.termsTemplate.findMany({ where: { companyId: c.companyId, OR: [{ isActive: true }, { id: c.termsTemplateId ?? "-" }] }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] });
  const [tasks, templates, history, library] = await Promise.all([
    latestRound("CONTRACT", id),
    db.contractTemplate.findMany({ where: { tenantId: user.tenantId, isActive: true }, orderBy: { name: "asc" } }),
    db.auditLog.findMany({ where: { tenantId: user.tenantId, entityType: "Contract", entityId: id }, orderBy: { createdAt: "desc" }, take: 50 }),
    getClauses(user.tenantId),
  ]);
  const active = activeStep(tasks);
  const decide = c.status === "PENDING_APPROVAL" && active.some((t) => canDecide(user, t));
  const deciderIds = tasks.map((t) => t.decidedById).filter((x): x is string => !!x);
  const names: Record<string, string> = Object.fromEntries((await db.user.findMany({ where: { id: { in: [...deciderIds, c.buyerAgreedById ?? "-", ...history.map((h) => h.userId ?? "-")] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const waitingFor = c.status === "PENDING_APPROVAL" ? (await activeDeciders("CONTRACT", c.id, c.createdById)).users.map((u) => u.name) : [];
  const notice = noticeDeadline(c);
  const open = !["ENDED", "TERMINATED"].includes(c.status);
  const editable = ["DRAFT", "REJECTED", "NEGOTIATION", "AGREED", "APPROVED", "ACTIVE"].includes(c.status);
  const latest = c.versions[0];
  const termDefs = await contractTermDefs(c, latest?.text);
  const termVals = asTermValues(c.terms);
  const termsFilled = termDefs.filter((d) => termVals[termKey(d.label)]?.trim()).length;
  const titles = clauseTitles(c.versions.find((v) => v.text)?.text ?? c.template?.body);
  const review = new Map(c.clauseReviews.map((r) => [r.title, r]));
  const openClauses = c.clauseReviews.filter((r) => ["ours", "theirs"].includes(r.status) && titles.includes(r.title)).map((r) => r.title);
  const ready = approvalReadiness(c, { versions: c.versions.length, latestVersion: latest?.versionNo ?? null, terms: termDefs, values: termVals, openClauses });
  const clauseEditable = manage && ["DRAFT", "NEGOTIATION", "AGREED", "REJECTED", "APPROVED"].includes(c.status);
  const beforeApproval = ["DRAFT", "NEGOTIATION", "AGREED", "REJECTED"].includes(c.status);
  const agreedLatest = (at: Date | null) => !!at && c.agreedVersionNo === latest?.versionNo;
  const stageIdx = CONTRACT_STAGES.findIndex((s) => (s.statuses as readonly string[]).includes(c.status));
  const tab = ["overview", "items", "tc", "documents", "approvals", "activity"].includes(sp.tab ?? "") ? sp.tab! : "overview";
  const tabHref = (t: string) => `/contracts/${id}?tab=${t}`;
  const days = c.endDate ? daysUntil(c.endDate) : null;
  const fact = (label: string, value: React.ReactNode) => <div><dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-0.5 text-slate-900">{value || "—"}</dd></div>;
  const supplierName = canOpenSuppliers(user) ? <Link href={`/suppliers/${c.supplierId}`} className="text-blue-700 hover:underline">{c.supplier.name}</Link> : c.supplier.name;
  const TABS: [string, string, number | null][] = [
    ["overview", "Overview", null], ["items", "Clauses, variables & items", titles.length || null], ["tc", "Terms & Conditions", null], ["documents", "Documents", c.versions.length || null],
    ["approvals", "Approvals & signature", null], ["activity", "Activity", c.comments.length || null],
  ];

  // What to do next, in one sentence.
  const next = (() => {
    if (c.status === "DRAFT") return termDefs.some((d) => d.required && !termVals[termKey(d.label)]?.trim()) ? { text: "Fill in the contract variables (the {blanks} in the clauses), then send it to the supplier.", href: `/contracts/${id}/terms`, label: "Fill in variables" } : { text: "Send the contract to the supplier for review, or agree it if no negotiation is needed.", href: tabHref("documents"), label: "Send to supplier" };
    if (c.status === "NEGOTIATION") return { text: agreedLatest(c.supplierAgreedAt) ? `The supplier agreed version ${c.agreedVersionNo}. Agree it too, then submit for approval.` : "Negotiate with the supplier. When the text is final, both sides click “We agree”.", href: tabHref("overview") + "#agreement", label: "Agreement" };
    if (c.status === "AGREED") return ready.every((r) => r.ok) ? { text: "Both sides agree the final version. Submit it for approval." } : { text: "Both sides agree. Finish the checklist below, then submit for approval." };
    if (c.status === "PENDING_APPROVAL") return { text: decide ? "Your approval is needed." : `Waiting for approval${active[0] ? ` by ${active[0].label}` : ""}.`, href: tabHref("approvals"), label: decide ? "Review and decide" : "See approvals" };
    if (c.status === "APPROVED") return manage ? { text: "Approved. Send it for e-signature, or mark it as signed if it was signed on paper.", href: tabHref("approvals"), label: "Signature" } : { text: "Fully approved. The contract owner now sends it for signature." };
    if (c.status === "SIGNING") return { text: manage ? "Out for e-signature. You are emailed when everyone has signed." : "Out for e-signature.", href: tabHref("approvals"), label: "See signers" };
    if (c.status === "REJECTED") return { text: `Rejected${c.rejectedReason ? `: “${c.rejectedReason}”` : ""}. Change it, agree it with the supplier again if needed, and resubmit.` };
    if (c.status === "ACTIVE" && notice && c.noticeDays && daysUntil(notice) <= 90 && daysUntil(notice) >= 0) return { text: `Renewal decision due: last day to cancel is ${formatDate(notice)}.`, href: `/contracts/${id}/renewal`, label: "Open renewal alert" };
    return null;
  })();

  return (
    <div className="max-w-6xl space-y-5">
      <Link href={canViewContracts(user) ? "/contracts" : "/approvals"} className="text-sm text-blue-700 hover:underline">← {canViewContracts(user) ? "Contracts" : "Approvals"}</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-600 text-xl font-semibold text-white">{c.supplier.name.slice(0, 1).toUpperCase()}</div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold text-slate-900">{c.name}</h1>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${CONTRACT_STATUS_STYLE[c.status]}`}>{CONTRACT_STATUS_LABEL[c.status]}</span>
            </div>
            <p className="text-sm text-slate-600"><span className="font-mono">{c.number}</span> · {supplierName}{c.type ? ` · ${c.type.name}` : ""} · Owner {c.owner.name}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {manage && editable && <Link href={`/contracts/${id}/edit`} className={btn} title="Change the contract's name, supplier, owners, dates, value, payment terms and other details">Edit details</Link>}
          {manage && ["AGREED", "REJECTED"].includes(c.status) && ready.every((r) => r.ok) && <Op id={id} op="submit" label="Submit for approval" cls={primary} />}
          {manage && c.status === "PENDING_APPROVAL" && <Op id={id} op="withdraw" label="Withdraw" hint="Take it back from approval, e.g. to change something. You can submit it again later." />}
          {manage && c.status === "ACTIVE" && <Link href={`/contracts/${id}/renewal`} className={btn}>Renewal</Link>}
          {manage && c.status === "ACTIVE" && <Op id={id} op="end" label="Mark as ended" hint="The contract has run its course. It moves to Ended and stops renewal reminders." />}
          {manage && open && c.status !== "DRAFT" && <Op id={id} op="terminate" label="Terminate" cls="rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50" hint="End this contract early. It stays in the system with status Terminated." />}
          {manage && !open && <Op id={id} op="reopen" label="Reopen" hint="Bring an ended or terminated contract back to active." />}
          {manage && <Link href={`/contracts/new?parent=${id}`} className={btn} title="Create a new contract linked under this one, e.g. a division agreement or an amendment under this master agreement. Supplier and category are copied.">+ Sub-contract</Link>}
        </div>
      </div>

      {/* Where the contract is on its path */}
      {c.status !== "TERMINATED" && (
        <ol className="grid grid-cols-6 gap-1 text-center text-xs">
          {CONTRACT_STAGES.map((s, i) => (
            <li key={s.key}>
              <div className={`h-1.5 rounded-full ${i < stageIdx ? "bg-green-500" : i === stageIdx ? (c.status === "REJECTED" ? "bg-red-500" : "bg-blue-600") : "bg-slate-200"}`} />
              <span className={`mt-1 block ${i === stageIdx ? "font-semibold text-slate-900" : "text-slate-500"}`}>{i < stageIdx ? "✓ " : ""}{s.label}</span>
            </li>
          ))}
        </ol>
      )}

      {sp.msg && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{sp.msg}</p>}
      {sp.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {next && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50 px-5 py-3">
          <p className="text-sm text-slate-800"><span className="mr-2 font-semibold text-blue-800">Next step</span>{next.text}</p>
          {next.href && <Link href={next.href} className={primary}>{next.label}</Link>}
        </div>
      )}

      <nav className="flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 text-sm">
        {TABS.map(([k, label, n]) => (
          <Link key={k} href={tabHref(k)} className={`whitespace-nowrap rounded-lg px-4 py-2 ${tab === k ? "bg-white font-medium text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
            {label}{n ? <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 text-xs">{n}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-5">
            <section className={`${card} grid gap-4 text-sm sm:grid-cols-3`}>
              {fact("Supplier", supplierName)}
              {fact("Type", c.type?.name)}
              {fact("Category", c.category ? `${c.category.code} ${c.category.name}` : null)}
              {fact("Contract owner", c.owner.name)}
              {fact("Business owner", c.businessOwner?.name)}
              {fact("Department", c.department?.name)}
              {fact("Annual value", Number(c.annualValue) ? formatMoney(c.annualValue, c.currencyCode) : null)}
              {fact("Total value", Number(c.totalValue) ? formatMoney(c.totalValue, c.currencyCode) : null)}
              {fact("Payment terms", c.paymentTerm?.name)}
              {fact("Incoterm", c.incoterm ? `${c.incoterm}${c.incotermPlace ? ` ${c.incotermPlace}` : ""}` : null)}
              {fact("Internal ref.", c.internalRef)}
              {fact("Part of", c.parent ? <Link href={`/contracts/${c.parent.id}`} className="text-blue-700 hover:underline">{c.parent.number} {c.parent.name}</Link> : null)}
              {c.description && <div className="sm:col-span-3">{fact("Description", <span className="whitespace-pre-wrap">{c.description}</span>)}</div>}
            </section>

            {beforeApproval && (
              <section id="agreement" className={`${card} space-y-3 text-sm`}>
                <h2 className="font-semibold text-slate-900">Agreement on the final version</h2>
                <p className="text-slate-600">Before approval, your company and the supplier must agree the same final version{latest ? ` (now version ${latest.versionNo})` : ""}. A new version clears the agreement.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className={`rounded-xl p-3 ${agreedLatest(c.supplierAgreedAt) ? "bg-green-50 text-green-800" : "bg-slate-50 text-slate-600"}`}>
                    <p className="font-medium">{agreedLatest(c.supplierAgreedAt) ? "✓" : "○"} Supplier</p>
                    <p className="text-xs">{agreedLatest(c.supplierAgreedAt) ? `${c.supplierAgreedBy}, ${formatDate(c.supplierAgreedAt)}` : "Not yet. They agree through their review link."}</p>
                  </div>
                  <div className={`rounded-xl p-3 ${agreedLatest(c.buyerAgreedAt) ? "bg-green-50 text-green-800" : "bg-slate-50 text-slate-600"}`}>
                    <p className="font-medium">{agreedLatest(c.buyerAgreedAt) ? "✓" : "○"} Your company</p>
                    <p className="text-xs">{agreedLatest(c.buyerAgreedAt) ? `${names[c.buyerAgreedById ?? ""] ?? ""}, ${formatDate(c.buyerAgreedAt)}` : "Not yet."}</p>
                  </div>
                </div>
                {manage && latest && !agreedLatest(c.buyerAgreedAt) && ["DRAFT", "NEGOTIATION", "REJECTED"].includes(c.status) && (
                  <form action={contractAction} className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="agree" />
                    {!agreedLatest(c.supplierAgreedAt) && (
                      <label className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                        <input type="checkbox" name="supplierOutside" /> The supplier already agreed this version outside the system (e.g. by email). Their name:
                        <input name="supplierName" placeholder="e.g. Ahmet Yılmaz" aria-label="Supplier contact name" className={`${ic} bg-white`} />
                      </label>
                    )}
                    <button className="rounded-lg bg-teal-600 px-3 py-2 text-sm font-medium text-white hover:bg-teal-700">We agree to version {latest.versionNo}</button>
                  </form>
                )}
                {manage && latest && ["DRAFT", "NEGOTIATION", "REJECTED"].includes(c.status) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                    <p className="text-xs text-slate-700"><b>Contract already final?</b> If no negotiation is needed, send version {latest.versionNo} straight for approval. After approval it goes for signature.</p>
                    <Op id={id} op="final_submit" label="Final: send for approval" cls="rounded-lg bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800" hint="No negotiation needed: records the agreement and sends this version straight to the approvers, then to signature." />
                  </div>
                )}
                {manage && c.status === "AGREED" && <Op id={id} op="unagree" label="Clear agreement (back to negotiation)" cls="text-xs text-slate-500 hover:underline" />}
              </section>
            )}

            {c.children.length > 0 && (
              <section className={`${card} text-sm`}>
                <h2 className="font-semibold text-slate-900">Sub-contracts</h2>
                <ul className="mt-1">{c.children.map((k) => <li key={k.id} className="py-1"><Link href={`/contracts/${k.id}`} className="text-blue-700 hover:underline">{k.number} {k.name}</Link> <span className="text-xs text-slate-500">{CONTRACT_STATUS_LABEL[k.status]}</span></li>)}</ul>
              </section>
            )}
          </div>

          <aside className="space-y-5">
            <section className={`${card} text-sm`}>
              <h2 className="mb-3 font-semibold text-slate-900">Dates</h2>
              <dl className="space-y-2">
                <div className="flex justify-between"><dt className="text-slate-500">Start</dt><dd>{formatDate(c.startDate) || "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">End</dt><dd>{c.evergreen ? "Evergreen" : formatDate(c.endDate) || "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Notice period</dt><dd>{c.noticeDays != null ? `${c.noticeDays} days` : "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Last day to cancel</dt><dd className={notice && c.noticeDays ? "font-semibold text-red-700" : ""}>{notice && c.noticeDays ? formatDate(notice) : "—"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Auto-renews</dt><dd>{c.autoRenew ? "Yes, 1 year" : "No"}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Signed</dt><dd>{formatDate(c.signedAt) || "—"}</dd></div>
              </dl>
              {days !== null && c.status === "ACTIVE" && <p className={`mt-3 rounded-lg px-3 py-2 text-center text-sm font-medium ${days < 0 ? "bg-slate-100 text-slate-600" : days <= 90 ? "bg-orange-50 text-orange-700" : "bg-green-50 text-green-700"}`}>{days < 0 ? "Ended" : `${days} days left`}</p>}
            </section>

            {beforeApproval && (
              <section className={`${card} text-sm`}>
                <h2 className="mb-2 font-semibold text-slate-900">Ready for approval?</h2>
                <ul className="space-y-1.5">{ready.map((r) => <li key={r.label} className={`flex gap-2 ${r.ok ? "text-slate-700" : "text-red-700"}`}><span>{r.ok ? "✅" : "⭕"}</span>{r.label}</li>)}</ul>
                {manage && ["AGREED", "REJECTED"].includes(c.status) && ready.every((r) => r.ok) && <div className="mt-3"><Op id={id} op="submit" label="Submit for approval" cls={`${primary} w-full`} /></div>}
              </section>
            )}
            {tasks.length > 0 && !beforeApproval && <ApprovalStepper tasks={tasks} names={names} />}
          </aside>
        </div>
      )}

      {tab === "items" && (
        <div className="space-y-5">
          <section className={`${card} space-y-3 text-sm`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">Clauses</h2>
                <p className="text-slate-600">{titles.length ? `${titles.length} clauses in the latest version. Mark each one during negotiation; open clauses block approval.` : "No clause headings found. Create the document from a clause template, or add clauses below."}</p>
              </div>
              {openClauses.length > 0 && <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-xs font-medium text-orange-700">{openClauses.length} open</span>}
            </div>
            {titles.length > 0 && (
              <form action={contractAction}>
                <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="clause_reviews" />
                <table className="w-full">
                  <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-2">Clause</th><th className="py-2">Status</th><th className="py-2">Comment</th></tr></thead>
                  <tbody>
                    {titles.map((t) => {
                      const r = review.get(t);
                      return (
                        <tr key={t} className="border-b border-slate-100 last:border-0">
                          <td className="py-1.5 pr-3 font-medium text-slate-800"><input type="hidden" name="title" value={t} />{t}{clauseEditable && latest?.text && !latest.fileName && <Link href={`/contracts/${id}/clause?n=${titles.indexOf(t)}`} className="ml-2 text-xs font-normal text-blue-700 hover:underline">Edit</Link>}</td>
                          <td className="py-1.5 pr-3">{clauseEditable ? <select name="status" defaultValue={r?.status ?? "open"} aria-label={`Status of ${t}`} className={ic}>{Object.entries(CLAUSE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select> : <span className={`rounded-full px-2 py-0.5 text-xs ${CLAUSE_STATUS[r?.status ?? "open"].cls}`}>{CLAUSE_STATUS[r?.status ?? "open"].label}</span>}</td>
                          <td className="py-1.5">{clauseEditable ? <input name="comment" defaultValue={r?.comment ?? ""} aria-label={`Comment on ${t}`} className={`${ic} w-full`} /> : <span className="text-slate-600">{r?.comment}</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {clauseEditable && <button className={`${btn} mt-2`}>Save clause status</button>}
              </form>
            )}
            {clauseEditable && (
              <div className="grid gap-3 border-t border-slate-100 pt-3 lg:grid-cols-2">
                <form action={contractAction} className="space-y-2 rounded-xl bg-slate-50 p-3">
                  <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="add_clause" />
                  <p className="font-medium text-slate-800">Add a clause from the library</p>
                  <div className="flex gap-2"><select name="clauseId" required aria-label="Library clause" className={`${ic} flex-1`}><option value="">Choose a clause…</option>{library.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select><button className={btn}>Add clause</button></div>
                </form>
                <form action={contractAction} className="space-y-2 rounded-xl border-2 border-dashed border-blue-200 p-3">
                  <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="add_clause" />
                  <p className="font-medium text-slate-800">+ Blank clause (write any missing clause)</p>
                  <input name="title" required placeholder="Title, e.g. Warranty" aria-label="Blank clause title" className={`${ic} w-full`} />
                  <textarea name="text" required rows={3} placeholder="Clause text" aria-label="Blank clause text" className={`${ic} block w-full`} />
                  <button className={btn}>Add to contract</button>
                </form>
                <p className="text-xs text-slate-500 lg:col-span-2">Each added clause creates a new version of the contract text. You can also upload your own Word file in Documents, without using clauses.</p>
              </div>
            )}
          </section>
          <section className={`${card} text-sm`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">Contract variables</h2>
                <p className="text-xs text-slate-500">The {"{blanks}"} in the clauses, e.g. price, lead time, scope. Not the same as Terms &amp; Conditions.</p>
                <p className="text-slate-600">{termDefs.length ? `${termsFilled} of ${termDefs.length} filled in${c.template ? `, from template “${c.template.name}”` : ""}.` : "No variables: clauses with {blanks} add them here."}</p>
              </div>
              {termDefs.length > 0 && <Link href={`/contracts/${id}/terms`} className={manage ? primary : btn}>{manage ? "Fill in / change variables" : "View variables"}</Link>}
            </div>
            {termDefs.length > 0 && (
              <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-3">
                {termDefs.map((d) => <div key={d.label}><dt className="text-xs text-slate-500">{d.label}{d.required ? " ✱" : ""}</dt><dd className={termVals[termKey(d.label)] ? "text-slate-900" : "text-yellow-700"}>{termVals[termKey(d.label)] || "to fill in"}</dd></div>)}
              </dl>
            )}
          </section>

          <section className={`${card} space-y-3 text-sm`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">Items and prices</h2>
                <p className="text-slate-600">The goods or services and agreed prices.{c.paymentTerm ? ` Payment: ${c.paymentTerm.name}.` : ""}{c.incoterm ? ` Delivery: ${c.incoterm}${c.incotermPlace ? ` ${c.incotermPlace}` : ""}.` : ""}</p>
              </div>
              {manage && <a href="/contract-items-template.csv" className="text-xs text-blue-700 hover:underline">Download the Excel/CSV template</a>}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-2 pr-2">Code</th><th className="py-2 pr-2">Description</th><th className="py-2 pr-2">Unit</th><th className="py-2 pr-2 text-right">Price</th><th className="py-2 pr-2">Cur.</th><th className="py-2 pr-2 text-right">Min qty</th><th className="py-2 pr-2 text-right">Lead time</th><th className="py-2 pr-2">Valid until</th><th className="py-2 pr-2">Notes</th><th /></tr></thead>
                <tbody>
                  {c.items.map((it) => manage && !["PENDING_APPROVAL", "SIGNING", "ENDED", "TERMINATED"].includes(c.status) ? (
                    <tr key={it.id} className="border-b border-slate-100">
                      <td colSpan={10} className="py-1">
                        <form action={saveItem} className="grid grid-cols-[6rem_1fr_4rem_6rem_4rem_5rem_5rem_8rem_1fr_auto] items-center gap-1">
                          <input type="hidden" name="id" value={id} /><input type="hidden" name="itemId" value={it.id} />
                          <input name="itemCode" defaultValue={it.itemCode ?? ""} aria-label="Item code" className={ic} />
                          <input name="description" defaultValue={it.description} required aria-label="Description" className={ic} />
                          <input name="unit" defaultValue={it.unit} aria-label="Unit" className={ic} />
                          <input name="price" defaultValue={String(Number(it.price))} aria-label="Price" className={`${ic} text-right`} />
                          <input name="currencyCode" defaultValue={it.currencyCode ?? c.currencyCode} aria-label="Currency" className={ic} />
                          <input name="minQty" defaultValue={it.minQty == null ? "" : String(Number(it.minQty))} aria-label="Minimum quantity" className={`${ic} text-right`} />
                          <input name="leadTimeDays" defaultValue={it.leadTimeDays ?? ""} aria-label="Lead time days" placeholder="days" className={`${ic} text-right`} />
                          <DateInput name="validUntil" defaultValue={isoDate(it.validUntil)} aria-label="Valid until" className={ic} />
                          <input name="notes" defaultValue={it.notes ?? ""} aria-label="Notes" className={ic} />
                          <span className="flex gap-1"><button className="rounded-md border border-slate-300 px-2 py-1 text-xs">Save</button><button name="delete" value="1" className="rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50">✕</button></span>
                        </form>
                      </td>
                    </tr>
                  ) : (
                    <tr key={it.id} className="border-b border-slate-100">
                      <td className="py-2 pr-2 font-mono text-xs">{it.itemCode}</td><td className="py-2 pr-2">{it.description}</td><td className="py-2 pr-2">{it.unit}</td>
                      <td className="py-2 pr-2 text-right">{Number(it.price).toLocaleString("en-GB", { maximumFractionDigits: 4 })}</td><td className="py-2 pr-2">{it.currencyCode ?? c.currencyCode}</td>
                      <td className="py-2 pr-2 text-right">{it.minQty == null ? "" : Number(it.minQty).toLocaleString("en-GB")}</td><td className="py-2 pr-2 text-right">{it.leadTimeDays != null ? `${it.leadTimeDays} d` : ""}</td>
                      <td className="py-2 pr-2">{formatDate(it.validUntil)}</td><td className="py-2 pr-2 text-slate-500">{it.notes}</td><td />
                    </tr>
                  ))}
                  {!c.items.length && <tr><td colSpan={10} className="py-4 text-center text-slate-500">No items yet.</td></tr>}
                </tbody>
              </table>
            </div>
            {manage && !["PENDING_APPROVAL", "SIGNING", "ENDED", "TERMINATED"].includes(c.status) && (
              <>
                <form action={saveItem} className="grid grid-cols-[6rem_1fr_4rem_6rem_4rem_5rem_5rem_8rem_1fr_auto] items-center gap-1 rounded-xl bg-slate-50 p-2">
                  <input type="hidden" name="id" value={id} />
                  <input name="itemCode" placeholder="Code" aria-label="New item code" className={ic} />
                  <input name="description" required placeholder="Description *" aria-label="New item description" className={ic} />
                  <input name="unit" placeholder="pcs" aria-label="New item unit" className={ic} />
                  <input name="price" required placeholder="Price *" aria-label="New item price" className={`${ic} text-right`} />
                  <input name="currencyCode" defaultValue={c.currencyCode} aria-label="New item currency" className={ic} />
                  <input name="minQty" placeholder="Min qty" aria-label="New item minimum quantity" className={`${ic} text-right`} />
                  <input name="leadTimeDays" placeholder="Days" aria-label="New item lead time" className={`${ic} text-right`} />
                  <DateInput name="validUntil" aria-label="New item valid until" className={ic} />
                  <input name="notes" placeholder="Notes" aria-label="New item notes" className={ic} />
                  <button className={primary}>Add item</button>
                </form>
                <form action={importItems} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <input type="hidden" name="id" value={id} />
                  <span className="text-slate-700">Import many items from Excel or CSV:</span>
                  <input type="file" name="file" accept=".xlsx,.csv" required aria-label="Items file" className="text-sm file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" />
                  <button className={btn}>Import</button>
                  <span className="text-xs text-slate-500">Rows with an item code that already exists update that item, e.g. new prices.</span>
                </form>
              </>
            )}
            {beforeApproval && (c.buyerAgreedAt || c.supplierAgreedAt) && <p className="text-xs text-amber-700">Changing items clears the agreement: both sides must agree again.</p>}
          </section>
        </div>
      )}

      {tab === "tc" && (
        <section className={`${card} space-y-4 text-sm`}>
          <div>
            <h2 className="font-semibold text-slate-900">Terms &amp; Conditions</h2>
            <p className="text-slate-600">The T&amp;C that apply to this contract. They are printed at the end of the contract PDF and Word file as &quot;Appendix: Terms and Conditions&quot;.</p>
          </div>
          {(() => {
            const current = c.termsText ? "This contract only (written below)" : c.termsTemplate ? c.termsTemplate.name : "None";
            const body = c.termsText ?? c.termsTemplate?.body ?? "";
            return (
              <>
                <p><span className="text-slate-500">Used now:</span> <b>{current}</b></p>
                {body && <div className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">{body}</div>}
                {manage && clauseEditable && (
                  <form action={contractAction} className="space-y-3 rounded-xl border border-slate-200 p-4">
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="set_tc" />
                    <label className="block"><span className="font-medium text-slate-700">Choose</span>
                      <select name="termsTemplateId" defaultValue={c.termsText ? "__own" : c.termsTemplateId ?? ""} aria-label="Terms and Conditions" className={`${ic} mt-1 w-full`}>
                        <option value="">No Terms &amp; Conditions</option>
                        {tcTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? " (default)" : ""}{c.supplier.termsTemplateId === t.id ? " (this supplier's)" : ""}</option>)}
                        <option value="__own">Write T&amp;C for this contract only…</option>
                      </select></label>
                    <label className="block"><span className="font-medium text-slate-700">T&amp;C for this contract only</span> <span className="text-xs text-slate-500">(used when &quot;Write T&amp;C for this contract only&quot; is chosen)</span>
                      <textarea name="termsText" defaultValue={c.termsText ?? ""} rows={8} aria-label="T&C text for this contract" className={`${ic} mt-1 w-full`} /></label>
                    <div className="flex flex-wrap items-center gap-3">
                      <button className={primary}>Save Terms &amp; Conditions</button>
                      {hasPermission(user, "admin.settings") && <Link href="/settings/terms" className="text-blue-700 hover:underline">Manage saved T&amp;C in Settings</Link>}
                    </div>
                  </form>
                )}
              </>
            );
          })()}
        </section>
      )}

      {tab === "documents" && (
        <div className="space-y-5">
          <section className={`${card} space-y-3 text-sm`}>
            <h2 className="font-semibold text-slate-900">Contract versions</h2>
            {c.versions.length ? (
              <table className="w-full">
                <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-2">Version</th><th className="py-2">From</th><th className="py-2">File</th><th className="py-2">Note</th><th className="py-2">Date</th><th /></tr></thead>
                <tbody>
                  {c.versions.map((v, i) => {
                    const prev = c.versions.slice(i + 1).find((x) => x.text);
                    return (
                      <tr key={v.id} className="border-b border-slate-100 align-top last:border-0">
                        <td className="py-2 pr-3 font-medium">v{v.versionNo}{c.agreedVersionNo === v.versionNo && (c.supplierAgreedAt || c.buyerAgreedAt) ? <span className="ml-1 rounded-full bg-teal-50 px-1.5 text-xs font-normal text-teal-700">agreed</span> : null}</td>
                        <td className="py-2 pr-3">{v.byName}<span className="block text-xs text-slate-500">{v.source}</span></td>
                        <td className="py-2 pr-3"><a href={`/contracts/${id}/versions/${v.versionNo}`} className="text-blue-700 hover:underline">{v.fileName ?? "Word file"}</a> · <a href={`/contracts/${id}/versions/${v.versionNo}?as=pdf`} className="text-xs text-blue-700 hover:underline">PDF</a></td>
                        <td className="py-2 pr-3 whitespace-pre-wrap text-slate-600">{v.note}</td>
                        <td className="py-2 pr-3 text-slate-500">{formatDate(v.createdAt)}</td>
                        <td className="py-2 text-right">{v.text && prev ? <Link href={`/contracts/${id}/compare?a=${prev.versionNo}&b=${v.versionNo}`} className="text-blue-700 hover:underline">Compare with v{prev.versionNo}</Link> : !v.text ? <span className="text-xs text-slate-400">PDF: no compare</span> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : <p className="text-slate-500">No document yet. Create the first draft from a template or upload a file.</p>}
            {manage && open && !["PENDING_APPROVAL", "SIGNING"].includes(c.status) && (
              <div className="flex flex-wrap gap-4 border-t border-slate-100 pt-3">
                <form action={contractAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="upload" />
                  <input type="file" name="file" accept=".docx,.pdf,.txt" required aria-label="Version file" className="text-sm file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm" />
                  <input name="note" placeholder="Note (optional)" aria-label="Version note" className={ic} />
                  <button className={btn}>Upload new version</button>
                  {c.status !== "APPROVED" && <label className="flex w-full items-center gap-2 text-xs text-slate-600"><input type="checkbox" name="final" /> This is the final contract, no negotiation needed: send it straight for approval (then signature).</label>}
                </form>
                {templates.length > 0 && (
                  <form action={contractAction} className="flex items-center gap-2">
                    <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="from_template" />
                    <select name="templateId" defaultValue={c.templateId ?? ""} aria-label="Template" className={ic}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
                    <button className={btn}>Create from template</button>
                  </form>
                )}
              </div>
            )}
            {manage && !templates.length && hasPermission(user, "admin.settings") && <p className="text-xs text-slate-500">Tip: add templates in <Link href="/settings/contract-types" className="text-blue-700 hover:underline">Settings → Contract types & templates</Link>.</p>}
          </section>

          {manage && (open || c.shares.length > 0) && (
            <section className={`${card} space-y-3 text-sm`}>
              <h2 className="font-semibold text-slate-900">Send to supplier or Legal for review</h2>
              <p className="text-slate-600">They get a link (no login). The supplier can download, upload their version, comment, and click “We agree”. You are emailed each time.</p>
              {open && !["ACTIVE", "PENDING_APPROVAL", "SIGNING"].includes(c.status) && (
                <form action={contractAction} className="grid gap-2 sm:grid-cols-5">
                  <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="share" />
                  <select name="role" aria-label="Send to" className={ic}><option value="supplier">Supplier</option><option value="legal">Legal</option></select>
                  <select name="mode" defaultValue="tracked" aria-label="File format" className={ic}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                  <input name="name" placeholder="Name" aria-label="Recipient name" className={ic} />
                  <input name="email" type="email" required placeholder="Email" aria-label="Recipient email" defaultValue={c.supplier.email ?? ""} className={ic} />
                  <button className={primary}>Send link</button>
                  <textarea name="message" rows={2} placeholder="Message (optional)" aria-label="Message" className={`${ic} sm:col-span-5`} />
                  <p className="text-xs text-slate-500 sm:col-span-5"><b>PDF</b>: read and comment only. <b>Locked Word</b>: comments only, cleaner than PDF. <b>Tracked changes</b> (recommended): edits allowed, every change shown. <b>Editable</b>: free editing; you still see changes with Compare.</p>
                </form>
              )}
              {c.shares.length > 0 && (
                <ul className="divide-y divide-slate-100">
                  {c.shares.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="w-16 font-medium">{s.role === "legal" ? "Legal" : "Supplier"}</span>
                      <span className="text-slate-700">{s.recipientName ? `${s.recipientName}, ` : ""}{s.recipientEmail}</span>
                      <span className="rounded-full bg-slate-100 px-2 text-xs text-slate-600">{MODES[s.mode] ?? s.mode}</span>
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
        </div>
      )}

      {tab === "approvals" && (
        <div className="space-y-5">
          {manage && c.status === "PENDING_APPROVAL" && waitingFor.length > 0 && <div className="flex justify-end"><Op id={id} op="remind_approvers" label="Email the approvers again" cls="text-sm text-blue-700 hover:underline" hint="Sends the 'Approval needed' email again to the people who must approve now." /></div>}
          {tasks.length > 0 ? <ApprovalStepper tasks={tasks} names={names} title="Internal approval" waitingFor={c.status === "PENDING_APPROVAL" ? waitingFor : undefined} /> : <p className={`${card} text-sm text-slate-600`}>Not submitted for approval yet. {beforeApproval ? "First both sides agree the final version, then submit it." : ""}</p>}
          {decide && (
            <form action={contractAction} className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
              <input type="hidden" name="id" value={id} />
              <p className="font-medium text-amber-900">{active[0]?.stepNo === Math.max(...tasks.map((t) => t.stepNo)) ? "You are the last approver: your approval completes it." : "Your approval moves it to the next approver."} Please read the contract below first.</p>
              {c.versions[0] && (
                <div className="space-y-2 rounded-xl border border-amber-200 bg-white p-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <p className="text-sm font-medium text-slate-900">Contract to approve: version {c.versions[0].versionNo}{c.versions[0].fileName ? ` · ${c.versions[0].fileName}` : ""}</p>
                    <span className="flex gap-3 text-sm">
                      <a href={`/contracts/${id}/versions/${c.versions[0].versionNo}?as=pdf&view=1`} target="_blank" rel="noopener" className="text-blue-700 hover:underline">Open in new tab</a>
                      <a href={`/contracts/${id}/versions/${c.versions[0].versionNo}`} className="text-blue-700 hover:underline">Download</a>
                    </span>
                  </div>
                  <iframe src={`/contracts/${id}/versions/${c.versions[0].versionNo}?as=pdf&view=1`} title="Contract to approve" className="h-[70vh] w-full rounded-lg border border-slate-200" />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <input name="reason" placeholder="Comment (required to reject)" aria-label="Comment" className={`${ic} flex-1 bg-white`} />
                <SubmitButton name="op" value="reject" className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-red-700 hover:bg-red-50">Reject</SubmitButton>
                <SubmitButton name="op" value="approve" className="rounded-lg bg-green-700 px-4 py-1.5 font-medium text-white hover:bg-green-800">Approve</SubmitButton>
              </div>
            </form>
          )}
          {tasks.some((t) => t.label.startsWith("Any approver")) && <p className="text-xs text-slate-500">&quot;Any approver&quot; means no contract approval rule matched, so anyone who may approve can decide.{hasPermission(user, "admin.settings") && <> Set up rules (e.g. Manager → Legal) in <Link href="/settings/approvals" className="text-blue-700 hover:underline">Settings → Approval workflows</Link>.</>}</p>}
          <SignaturePanel contract={c} manage={manage} signedVersionNo={c.versions.find((v) => v.source === "signed")?.versionNo} />
        </div>
      )}

      {tab === "activity" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className={`${card} space-y-3 text-sm`}>
            <h2 className="font-semibold text-slate-900">Comments</h2>
            <form action={contractAction} className="space-y-2">
              <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="comment" />
              <textarea name="text" rows={3} required placeholder="Write a comment for the team…" aria-label="Comment" className={`${ic} block w-full`} />
              <button className={btn}>Add comment</button>
            </form>
            <ul className="space-y-3">
              {c.comments.map((m) => (
                <li key={m.id} className="flex gap-3">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ${m.source === "supplier" ? "bg-teal-600" : m.source === "legal" ? "bg-violet-600" : "bg-blue-600"}`}>{m.byName.slice(0, 1).toUpperCase()}</span>
                  <div><p className="text-xs text-slate-500"><b className="text-slate-800">{m.byName}</b> · {m.source === "team" ? "team" : m.source} · {formatMoment(m.createdAt)}</p><p className="whitespace-pre-wrap text-slate-800">{m.text}</p></div>
                </li>
              ))}
              {!c.comments.length && <li className="text-slate-500">No comments yet.</li>}
            </ul>
          </section>
          <section className={`${card} text-sm`}>
            <h2 className="font-semibold text-slate-900">History</h2>
            <ul className="mt-2 divide-y divide-slate-100">
              {history.map((h) => (
                <li key={h.id} className="flex justify-between gap-3 py-1.5">
                  <span className="text-slate-700">{h.action.replace("contract.", "").replace(/_/g, " ")}{h.userId && names[h.userId] ? <span className="text-slate-500"> · {names[h.userId]}</span> : null}</span>
                  <span className="shrink-0 text-slate-500">{formatMoment(h.createdAt)}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
