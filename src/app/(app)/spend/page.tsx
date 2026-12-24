import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { applyFilter, canManageSpend, canViewSpend, filterQuery, loadSpend, sumBy, total } from "@/lib/spend";
import { Bars, Columns, Filters, MONTHS, MissingRates, NoSpend, Notice, SpendHeader, Tile, card, change, money, percent, primary, secondary, unsortedCount } from "./ui";

export default async function SpendPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!canViewSpend(user)) return <p className="text-slate-600">You do not have access to Spend analysis.</p>;
  const manage = canManageSpend(user), f = await searchParams;
  const s = await loadSpend(user), r = applyFilter(s, f);
  const sum = total(r.lines), before = total(r.before);
  const lines = (extra: Record<string, string>) => `/spend/lines${filterQuery(f, { year: r.all ? "all" : String(r.year), ...extra })}`;
  const kind = (k: string | null) => total(r.lines.filter((l) => l.categoryId && (s.category.get(l.categoryId)?.kind ?? null) === k));
  const direct = kind("DIRECT"), indirect = kind("INDIRECT"), undecided = kind(null);
  const contract = total(r.lines.filter((l) => l.underContract));
  const cats = [...sumBy(r.lines, (l) => l.categoryId)].sort((a, b) => b[1] - a[1]);
  const top = cats.filter(([id]) => id).slice(0, 9), unsorted = cats.find(([id]) => !id)?.[1] ?? 0, otherCats = cats.filter(([id]) => id).slice(9);
  const sup = [...sumBy(r.lines, (l) => l.supplierId)].sort((a, b) => b[1] - a[1]);
  const rest = sup.slice(8);
  const time = r.all
    ? [...r.years].reverse().map((y) => ({ key: String(y), label: String(y), value: total(r.lines.filter((l) => l.date.getUTCFullYear() === y)), href: `/spend${filterQuery(f, { year: String(y) })}` }))
    : MONTHS.map((label, i) => ({ key: label, label, value: total(r.lines.filter((l) => l.date.getUTCMonth() === i)), href: lines({ month: String(i + 1) }) }));
  const versus = r.all ? null : change(sum, before);
  return (
    <div className="max-w-6xl space-y-5">
      <SpendHeader active="overview" manage={manage} filter={f} toSort={unsortedCount(s)} intro={`All purchases without VAT, in ${s.currency}: your sent POs${manage ? " and the files you uploaded" : " and uploaded files"}.`}>
        <a href={`/spend/export${filterQuery(f, { year: r.all ? "all" : String(r.year) })}`} className={secondary}>Export Excel</a>
        {manage && <Link href="/spend/upload" className={primary}>Upload purchases</Link>}
      </SpendHeader>
      <Notice msg={f.msg} error={f.error} />
      <MissingRates s={s} />
      {!s.lines.length ? <NoSpend manage={manage} /> : (
        <>
          <Filters s={s} r={r} f={f} path="/spend" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label={`Total spend, ${r.label}`} value={money(sum, s.currency)} note={versus ? `${versus} ${r.beforeLabel}` : `${sup.length} supplier${sup.length === 1 ? "" : "s"}`} href={lines({})} />
            <Tile label="Direct spend" value={money(direct, s.currency)} note={`${percent(direct, sum)} of spend`} href={lines({ kind: "DIRECT" })} />
            <Tile label="Indirect spend" value={money(indirect, s.currency)} note={`${percent(indirect, sum)} of spend`} href={lines({ kind: "INDIRECT" })} />
            {s.hasContracts ? <Tile label="Under contract" value={percent(contract, sum)} note={`${money(contract, s.currency)} of ${money(sum, s.currency)}`} href={lines({ contract: "1" })} /> : <Tile label="Suppliers used" value={String(sup.length)} note={r.label} />}
          </div>
          {undecided > 0 && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{money(undecided, s.currency)} is in categories that are not marked as direct or indirect.{" "}
              {hasPermission(user, "admin.settings") ? <Link href="/settings/categories" className="font-medium underline">Mark them in Settings</Link> : "Ask your company admin to mark them in Settings."}</p>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className={card}>
              <h2 className="mb-2 font-semibold text-slate-900">Spend by category</h2>
              <Bars currency={s.currency} sum={sum} rows={[
                ...top.map(([id, value]) => ({ key: id!, label: s.category.get(id!)?.name ?? "?", value, href: lines({ category: id! }) })),
                ...(otherCats.length ? [{ key: "other", label: `${otherCats.length} other categories`, value: otherCats.reduce((x, [, v]) => x + v, 0) }] : []),
                ...(unsorted ? [{ key: "none", label: "Not sorted yet", value: unsorted, href: manage ? "/spend/sort" : lines({ category: "none" }) }] : []),
              ]} />
            </section>
            <section className={card}>
              <h2 className="mb-2 font-semibold text-slate-900">Top suppliers</h2>
              <Bars currency={s.currency} sum={sum} rows={[
                ...sup.slice(0, 8).map(([id, value]) => ({ key: id, label: s.supplier.get(id)?.name ?? "?", value, href: lines({ supplier: id }) })),
                ...(rest.length ? [{ key: "rest", label: `${rest.length} other${rest.length === 1 ? "" : "s"}`, value: rest.reduce((x, [, v]) => x + v, 0) }] : []),
              ]} />
            </section>
          </div>
          <section className={card}>
            <h2 className="mb-2 font-semibold text-slate-900">Spend per {r.all ? "year" : "month"}</h2>
            <Columns rows={time} currency={s.currency} />
          </section>
          {s.hasContracts && <p className="text-xs text-slate-500">Under contract means the supplier had a signed contract on the day of the purchase. NDAs and employment contracts do not count.</p>}
        </>
      )}
    </div>
  );
}
