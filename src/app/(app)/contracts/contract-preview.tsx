import Link from "next/link";
import { termKey, type TermDef } from "@/lib/contracts";

// Template text with its {terms} highlighted: blue = filled in, yellow = still empty. Headings ("# ...") become clauses.
export function ContractPreview({ body, terms, values, builtIn, termHref }: { body: string; terms: TermDef[]; values: Record<string, string>; builtIn: Record<string, string>; termHref?: (i: number) => string }) {
  const index = new Map(terms.map((t, i) => [termKey(t.label), i]));
  const lines = body.split("\n");
  const clauses = lines.map((l, i) => ({ l, i })).filter((x) => /^#{1,3} /.test(x.l)).map((x) => ({ id: `clause-${x.i}`, label: x.l.replace(/^#+ /, "") }));
  const renderLine = (line: string, key: number) => {
    const parts = line.split(/(\{[^{}\n]{1,80}\})/g);
    return parts.map((p, j) => {
      const m = p.match(/^\{(.+)\}$/);
      if (!m) return <span key={`${key}-${j}`}>{p}</span>;
      const k = termKey(m[1]);
      if (k in builtIn) return <mark key={`${key}-${j}`} className="rounded bg-sky-100 px-0.5 text-sky-900" title={`From the contract: ${m[1]}`}>{builtIn[k] || m[1]}</mark>;
      const i = index.get(k);
      const v = values[k]?.trim();
      const cls = v ? "rounded bg-blue-100 px-1 text-blue-900 ring-1 ring-blue-200" : "rounded bg-yellow-100 px-1 text-yellow-900 ring-1 ring-yellow-300";
      const content = v || m[1];
      return i !== undefined && termHref ? <Link key={`${key}-${j}`} href={termHref(i)} className={`${cls} hover:ring-2`} title={`Click to fill in: ${m[1]}`}>{content}</Link> : <mark key={`${key}-${j}`} className={cls}>{content}</mark>;
    });
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_12rem]">
      <article className="max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 font-serif text-[15px] leading-7 text-slate-800 shadow-inner">
        {lines.map((l, i) => /^#{1,3} /.test(l)
          ? <h3 key={i} id={`clause-${i}`} className="mt-4 mb-1 scroll-mt-4 font-sans text-sm font-semibold uppercase tracking-wide text-slate-900">{renderLine(l.replace(/^#+ /, ""), i)}</h3>
          : l.trim() ? <p key={i} className="mb-2">{renderLine(l, i)}</p> : <div key={i} className="h-2" />)}
      </article>
      <aside className="space-y-3 text-sm">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Clauses</p>
          {clauses.length ? <ul className="space-y-1">{clauses.map((c) => <li key={c.id}><a href={`#${c.id}`} className="text-blue-700 hover:underline">{c.label}</a></li>)}</ul> : <p className="text-xs text-slate-500">Add heading lines starting with “# ” to the template to list clauses here.</p>}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
          <p><mark className="rounded bg-yellow-100 px-1 ring-1 ring-yellow-300">yellow</mark> to fill in</p>
          <p className="mt-1"><mark className="rounded bg-blue-100 px-1 ring-1 ring-blue-200">blue</mark> filled in</p>
          <p className="mt-1"><mark className="rounded bg-sky-100 px-1">light blue</mark> from contract details</p>
        </div>
      </aside>
    </div>
  );
}
