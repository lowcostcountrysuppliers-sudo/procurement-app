import Link from "next/link";
import { notFound } from "next/navigation";
import { DateInput } from "@/components/date-input";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { canViewAllPOs, formatDate, formatMoney, isoDate } from "@/lib/po";
import { moduleOn } from "@/lib/modules";
import { canManageEvaluations, encodeScorer, evaluationWhere, myDepartments, poFacts, scoreIsMine, scorerName, scorerOptions, supplierRecipient } from "@/lib/evaluations";
import { TONE_LABEL, TONE_TEXT, scoreTone } from "@/lib/evaluation-shared";
import { ScoreRing } from "@/components/score";
import { SubmitButton } from "@/components/submit-button";
import { ScorePanel, type PanelScore } from "./score-panel";
import { ActionItem } from "../action-item";
import { addAction, evaluationAction } from "../actions";
import { Notice, card, input, primary, secondary } from "../ui";

export default async function EvaluationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  if (!moduleOn(user.tenant, "evaluations")) notFound();
  const e = await db.supplierEvaluation.findFirst({
    where: { AND: [{ id }, await evaluationWhere(user)] },
    include: { supplier: { include: { contacts: true } }, scores: { orderBy: { sortOrder: "asc" }, omit: { fileData: true } }, actions: { orderBy: { dueDate: "asc" }, include: { owner: { select: { name: true } } } } },
  });
  if (!e) notFound();
  const manage = canManageEvaluations(user);
  const [people, departments, facts, previous] = await Promise.all([
    scorerOptions(user.tenantId), myDepartments(user.id), poFacts(user, [e.supplierId], e.periodFrom, e.periodTo),
    db.supplierEvaluation.findFirst({ where: { supplierId: e.supplierId, status: "SUBMITTED", id: { not: id }, periodTo: { lt: e.periodTo } }, orderBy: { periodTo: "desc" }, select: { period: true, total: true } }),
  ]);
  const green = Number(e.greenFrom), amber = Number(e.amberFrom);
  const finished = e.status === "SUBMITTED";
  const total = e.total == null ? null : Number(e.total);
  const tone = scoreTone(total, green, amber);
  const done = e.scores.filter((s) => s.submittedAt).length;
  const nameOf = async (uid: string | null) => (uid ? (people.people.find((p) => p.id === uid)?.name ?? (await db.user.findUnique({ where: { id: uid }, select: { name: true } }))?.name ?? "") : "");
  const f = facts.get(e.supplierId);
  const confirm = f?.confirmDays.length ? f.confirmDays.reduce((a, b) => a + b, 0) / f.confirmDays.length : null;

  // Until everyone has submitted, evaluators do not see each other's scores, so nobody is influenced.
  const scores: PanelScore[] = await Promise.all(e.scores.map(async (s) => {
    const mine = !finished && !s.submittedAt && scoreIsMine(s, user.id, departments);
    const visible = finished || mine || s.scoredById === user.id;
    return {
      id: s.id, name: s.name, help: s.help ?? "", weight: s.weight, by: scorerName(s, people), scorer: encodeScorer(s), mine, visible, submitted: !!s.submittedAt,
      score: visible ? s.score : null, comment: visible ? (s.comment ?? "") : "", fileName: visible ? (s.fileName ?? "") : "", scoredBy: s.submittedAt ? await nameOf(s.scoredById) : "",
    };
  }));
  const to = supplierRecipient(e.supplier);
  const op = (o: string, label: string, cls = secondary) => (
    <form action={evaluationAction}><input type="hidden" name="id" value={id} /><SubmitButton name="op" value={o} className={cls}>{label}</SubmitButton></form>
  );
  const factItems: [string, string][] = [
    ...(moduleOn(user.tenant, "purchase_orders") ? [["Orders in this period", String(f?.count ?? 0)] as [string, string]] : []),
    ...(f && canViewAllPOs(user) ? [["Total ordered", [...f.totals].map(([c, v]) => formatMoney(v, c)).join(" + ")] as [string, string]] : []),
    ...(confirm != null ? [["Confirms orders in", confirm < 1 ? "less than a day" : `${confirm.toFixed(1)} days on average`] as [string, string]] : []),
    ["Last score", previous ? `${Number(previous.total)} / 10 (${previous.period})` : "First evaluation"],
  ];

  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/evaluations" className="text-sm text-blue-700 hover:underline">← Vendor evaluation</Link>
      <Notice msg={sp.msg} error={sp.error} />

      <section className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold text-slate-900">Supplier evaluation {e.period}</h1>
          <p className="text-sm text-slate-600">Supplier: {manage ? <Link href={`/suppliers/${e.supplierId}`} className="font-semibold text-slate-900 hover:underline">{e.supplier.name}</Link> : <b className="text-slate-900">{e.supplier.name}</b>}</p>
          <p className="text-sm text-slate-600">Evaluators: <b className="text-slate-900">{[...new Set(scores.map((s) => s.by))].join(", ")}</b></p>
          <p className="text-sm text-slate-600">{finished ? <>Submitted: <b className="text-slate-900">{formatDate(e.submittedAt)}</b></> : <>Deadline: <b className={e.deadline < today() ? "text-red-700" : "text-slate-900"}>{formatDate(e.deadline)}</b></>}{e.sentAt && ` · Result sent to ${e.sentTo} on ${formatDate(e.sentAt)}`}</p>
          {finished && (
            <div className="flex flex-wrap gap-2 pt-2">
              <a href={`/evaluations/${id}/export/xlsx`} className={secondary}>Export Excel</a>
              <a href={`/evaluations/${id}/export/pdf`} className={secondary}>Export PDF</a>
              {manage && <a href="#send" className={secondary}>Send result to supplier</a>}
            </div>
          )}
        </div>
        {finished ? <ScoreRing value={total! / 10} label={String(total)} tone={tone} caption={`out of 10 · ${TONE_LABEL[tone]}`} /> : <ScoreRing value={done / e.scores.length} label={`${done}/${e.scores.length}`} tone="none" caption="scores submitted" />}
      </section>

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {factItems.map(([k, v]) => <div key={k} className="rounded-xl border border-slate-200 bg-white px-4 py-3"><dt className="text-xs text-slate-500">{k}</dt><dd className="text-sm font-semibold text-slate-900">{v}</dd></div>)}
      </dl>

      {finished && tone === "red" && manage && !e.actions.length && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><b>This is a red score.</b> Please add an improvement action below, with a responsible person and a due date.</p>}

      <ScorePanel key={`${e.status}-${done}-${scores.map((s) => s.scorer + s.score).join()}`} id={id} scores={scores} green={green} amber={amber} manage={manage && !finished}
        people={people.people.map((p) => ({ id: p.id, name: p.name }))} departments={people.departments.filter((d) => d.members).map((d) => d.name)} />

      {(e.actions.length > 0 || (manage && finished)) && (
        <section className={card}>
          <h2 className="font-semibold text-slate-900">Improvement actions</h2>
          {e.actions.length > 0 && <ul className="mt-2 divide-y divide-slate-100">{e.actions.map((a) => <ActionItem key={a.id} action={{ ...a, ownerName: a.owner.name }} canClose={manage || a.ownerId === user.id} canDelete={manage} from={`/evaluations/${id}`} />)}</ul>}
          {manage && finished && (
            <form action={addAction} className="mt-3 grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-[1fr_12rem_10rem_auto]">
              <input type="hidden" name="evaluationId" value={id} />
              <input name="description" required placeholder="What must the supplier improve?" aria-label="What must the supplier improve?" className={input} />
              <select name="ownerId" required defaultValue={user.id} aria-label="Responsible person" className={input}>{people.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <DateInput name="dueDate" required min={isoDate(today())} aria-label="Due date" className={input} />
              <SubmitButton className={primary}>Add action</SubmitButton>
            </form>
          )}
        </section>
      )}

      {manage && finished && (
        <section id="send" className={card}>
          <h2 className="font-semibold text-slate-900">Send the result to the supplier</h2>
          <p className="mt-1 text-sm text-slate-600">The supplier gets the total and the score per criterion. Your internal comments, files and improvement actions are not included.</p>
          <form action={evaluationAction} className="mt-3 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="id" value={id} />
            <input name="name" defaultValue={to.name} placeholder="Contact name" aria-label="Contact name" className={input} />
            <input name="email" type="email" required defaultValue={to.email} placeholder="Email address" aria-label="Email address" className={input} />
            <textarea name="message" rows={3} placeholder="Your message to the supplier (optional)" aria-label="Message" className={`${input} sm:col-span-2`} />
            <div><SubmitButton name="op" value="send" className={primary}>{e.sentAt ? "Send again" : "Send result to supplier"}</SubmitButton></div>
          </form>
        </section>
      )}

      {manage && (
        <section className={`${card} flex flex-wrap items-center gap-3`}>
          {!finished ? (
            <>
              <form action={evaluationAction} className="flex items-center gap-2">
                <input type="hidden" name="id" value={id} />
                <DateInput name="deadline" defaultValue={isoDate(e.deadline)} min={isoDate(today())} required aria-label="New deadline" className={input} />
                <SubmitButton name="op" value="deadline" className={secondary}>Change deadline</SubmitButton>
              </form>
              {op("remind", "Send reminder now")}
            </>
          ) : op("reopen", "Reopen for changes")}
          <details className="ml-auto text-sm">
            <summary className="cursor-pointer text-red-600">Delete</summary>
            <div className="mt-2 space-y-2"><p className="text-slate-600">This removes the evaluation and its scores for good.</p>{op("delete", "Yes, delete this evaluation", "rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700")}</div>
          </details>
        </section>
      )}
      <p className={`text-xs ${TONE_TEXT.none}`}>Green from {green}, amber from {amber}, red below {amber}.</p>
    </div>
  );
}
