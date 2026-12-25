import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { canManageSpend, canViewSpend } from "@/lib/spend";
import { STEPS, STEP_LABEL, TYPE_LABEL, canEditSaving, canViewSavings, isAgreed, loadSavings } from "@/lib/savings";
import { canViewAllPOs, formatDate, isoDate } from "@/lib/po";
import { SubmitButton } from "@/components/submit-button";
import { MissingRates, Notice, SpendHeader, card, money, price, primary, secondary, unsortedCount } from "../../ui";
import { SavingFields } from "../fields";
import { savingChoices } from "../form";
import { addProof, deleteSaving, moveSaving, removeProof, saveSaving } from "../actions";
import { StepPill } from "../ui";

const LIMIT = 50;
const NEXT = { IDEA: "Start working on it", IN_PROGRESS: "The supplier agreed", AGREED: "It is done", DONE: null, DROPPED: null } as const;

export default async function SavingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser(), { id } = await params, f = await searchParams;
  if (!canViewSavings(user)) return <p className="text-slate-600">You do not have access to savings.</p>;
  const { s, savings } = await loadSavings(user, f.in), x = savings.find((y) => y.id === id), c = s.currency, back = <Link href="/spend/savings" className="block w-fit text-sm text-blue-700 hover:underline">← All savings</Link>;
  const header = <SpendHeader full={canViewSpend(user)} active="savings" s={s} path={`/spend/savings/${id}`} manage={canManageSpend(user)} filter={{ in: f.in }} toSort={canViewSpend(user) ? unsortedCount(s) : 0} intro="One saving, from the idea to the result." />;
  if (!x) return <div className="max-w-5xl space-y-5">{header}{back}<p className="text-sm text-slate-600">This saving does not exist, or it belongs to somebody else.</p></div>;
  const edit = canEditSaving(user, x), choices = edit ? await savingChoices(user, x) : null, at = STEPS.indexOf(x.step), next = STEPS[at + 1], bad = x.uses.filter((u) => u.tooDear), openPOs = canViewAllPOs(user), str = (v: unknown) => (v === null ? "" : String(Number(v)));
  const hidden = <input type="hidden" name="id" value={x.id} />;
  return (
    <div className="max-w-5xl space-y-5">
      {header}{back}
      <Notice msg={f.msg} error={f.error} />
      <MissingRates s={s} />
      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><h2 className="text-lg font-bold text-slate-900">{x.title}</h2><p className="text-sm text-slate-600">{[TYPE_LABEL[x.type], x.owner.name, x.supplier?.name, x.itemNo && `item ${x.itemNo}`].filter(Boolean).join(" · ")}</p></div>
          <StepPill step={x.step} />
        </div>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STEPS.map((step, i) => <li key={step} aria-current={i === at ? "step" : undefined} className={`rounded-lg px-3 py-2 text-sm font-semibold ${i < at ? "bg-blue-100 text-blue-900" : i === at ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-500"}`}>{i < at ? "✓" : `${i + 1}.`} {STEP_LABEL[step]}</li>)}
        </ol>
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div><dt className="text-slate-500">Expected per year</dt><dd className="text-xl font-bold text-slate-900">{money(x.expectedShown, c)}</dd></div>
          <div><dt className="text-slate-500">Achieved so far</dt><dd className="text-xl font-bold text-slate-900">{isAgreed(x) ? money(x.achievedShown ?? 0, c) : "–"}</dd><dd className="text-xs text-slate-500">{x.achieved !== null ? "entered by hand" : x.auto ? "calculated from purchases" : isAgreed(x) ? "not entered yet" : ""}</dd></div>
          <div><dt className="text-slate-500">Valid from</dt><dd className="font-semibold text-slate-900">{x.startsOn ? formatDate(x.startsOn) : "Not known yet"}</dd></div>
          <div><dt className="text-slate-500">{x.type === "AVOIDANCE" ? "Asked → agreed price" : "Old → new price"}</dt><dd className="font-semibold tabular-nums text-slate-900">{x.oldPrice !== null && x.newPrice !== null ? `${price(Number(x.oldPrice), x.currencyCode)} → ${price(Number(x.newPrice), x.currencyCode)}` : "–"}</dd></div>
        </dl>
        {!edit && x.note && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{x.note}</p>}
        {edit && (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            {next && at >= 0 && <form action={moveSaving}>{hidden}<SubmitButton name="step" value={next} className={primary}>{NEXT[x.step]}: move to {STEP_LABEL[next]}</SubmitButton></form>}
            {at > 0 && <form action={moveSaving}>{hidden}<SubmitButton name="step" value={STEPS[at - 1]} className={secondary}>Back to {STEP_LABEL[STEPS[at - 1]]}</SubmitButton></form>}
            {x.step === "DROPPED" ? <form action={moveSaving}>{hidden}<SubmitButton name="step" value="IDEA" className={secondary}>Open it again</SubmitButton></form> : x.step !== "DONE" && <form action={moveSaving}>{hidden}<SubmitButton name="step" value="DROPPED" className={secondary}>Drop it</SubmitButton></form>}
          </div>
        )}
      </section>
      {bad.length > 0 && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"><b>Check:</b> {bad.length} purchase{bad.length === 1 ? "" : "s"} since the start {bad.length === 1 ? "has" : "have"} a higher price than agreed. {bad.length === 1 ? "It is" : "They are"} marked below.</p>}
      {x.auto && isAgreed(x) && (
        <section className={card}>
          <h2 className="font-semibold text-slate-900">Purchases that count <span className="font-normal text-slate-500">({x.uses.length})</span></h2>
          {!x.uses.length ? <p className="mt-2 text-sm text-slate-600">No purchase of item {x.itemNo}{x.supplier ? ` from ${x.supplier.name}` : ""} since {formatDate(x.startsOn)}. New POs and uploads with this item number are counted automatically.</p> : (
            <div className="overflow-x-auto"><table className="mt-2 w-full text-left text-sm">
              <thead className="text-xs text-slate-500"><tr>{["Date", "PO or invoice", "Supplier"].map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}{["Quantity", "Price paid", "Saved"].map((h) => <th key={h} className="px-3 py-2 text-right font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">{x.uses.slice(0, LIMIT).map((u) => (
                <tr key={u.line.id} className={u.tooDear ? "bg-amber-50" : ""}><td className="whitespace-nowrap py-2 pr-3">{formatDate(u.line.date)}</td><td className="whitespace-nowrap py-2 pr-3">{u.line.poId && openPOs ? <Link href={`/purchase-orders/${u.line.poId}`} className="text-blue-700 hover:underline">{u.line.poNo}</Link> : u.line.invoiceNo ?? u.line.poNo ?? "Uploaded"}</td><td className="py-2 pr-3">{s.supplier.get(u.line.supplierId)?.name}</td><td className="px-3 py-2 text-right tabular-nums">{u.line.quantity?.toLocaleString("en-GB")}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{price(u.paid, x.currencyCode)}{u.tooDear && <span className="block text-xs font-semibold text-amber-800">⚠ higher than agreed</span>}</td><td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{money(u.saved, c)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          {x.uses.length > LIMIT && <p className="mt-2 text-xs text-slate-500">The newest {LIMIT} are shown. All {x.uses.length.toLocaleString("en-GB")} count.</p>}
        </section>
      )}
      <section className={card}>
        <h2 className="font-semibold text-slate-900">Proof</h2>
        <p className="text-sm text-slate-600">For example the new price list, the email from the supplier or the contract.</p>
        {x.files.length > 0 && <ul className="mt-2 divide-y divide-slate-100 text-sm">{x.files.map((file) => <li key={file.id} className="flex items-center gap-3 py-2"><a href={`/spend/savings/${x.id}/files/${file.id}`} className="min-w-0 flex-1 truncate text-blue-700 hover:underline">{file.fileName}</a><span className="text-xs text-slate-500">{formatDate(file.createdAt)}</span>{edit && <form action={removeProof}>{hidden}<input type="hidden" name="fileId" value={file.id} /><SubmitButton className="text-red-600 hover:underline">Remove</SubmitButton></form>}</li>)}</ul>}
        {!x.files.length && !edit && <p className="mt-2 text-sm text-slate-500">No files.</p>}
        {edit && <form action={addProof} className="mt-3 flex flex-wrap items-center gap-2">{hidden}<input type="file" name="files" multiple required aria-label="Files" className="max-w-full text-sm" /><SubmitButton className={secondary}>Add file</SubmitButton></form>}
      </section>
      {choices && (
        <>
          <form key={x.updatedAt.getTime()} action={saveSaving} className={`${card} space-y-5`}>
            <h2 className="font-semibold text-slate-900">Details</h2>{hidden}
            <SavingFields existing {...choices} values={{ title: x.title, type: x.type, ownerId: x.ownerId, companyId: x.companyId, supplierId: x.supplierId ?? "", categoryId: x.categoryId ?? "", itemNo: x.itemNo ?? "", currencyCode: x.currencyCode, oldPrice: str(x.oldPrice), newPrice: str(x.newPrice), yearlyQty: str(x.yearlyQty), expected: x.oldPrice !== null && x.newPrice !== null && x.yearlyQty !== null && Math.abs((Number(x.oldPrice) - Number(x.newPrice)) * Number(x.yearlyQty) - Number(x.expected)) < 0.01 ? "" : Number(x.expected) ? str(x.expected) : "", achieved: str(x.achieved), startsOn: isoDate(x.startsOn), note: x.note ?? "" }} />
            <SubmitButton className={primary}>Save changes</SubmitButton>
          </form>
          <details className="text-sm"><summary className="w-fit cursor-pointer text-red-600 hover:underline">Delete this saving</summary><form action={deleteSaving} className="mt-2 flex flex-wrap items-center gap-3 text-slate-700">{hidden}It disappears with its files, also from the KPIs. <SubmitButton className="rounded-md bg-red-600 px-3 py-1.5 font-medium text-white">Yes, delete</SubmitButton></form></details>
        </>
      )}
    </div>
  );
}
