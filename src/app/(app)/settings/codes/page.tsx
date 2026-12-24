import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { SubmitButton } from "@/components/submit-button";
import { codeAction } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

const LISTS = { gl: { title: "GL accounts", one: "GL account", example: "5000 · Raw material" }, cc: { title: "Cost centres", one: "cost centre", example: "200 · Production" } };

export default async function CodesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const sp = await searchParams;
  const list = sp.list === "cc" ? "cc" : "gl", t = LISTS[list];
  const companies = await db.company.findMany({ where: { id: { in: user.memberships.map((m) => m.companyId) } }, orderBy: { name: "asc" } });
  const c = companies.find((x) => x.id === sp.company) ?? companies[0];
  if (!c) return <p>No company found.</p>;
  const q = (sp.q ?? "").trim();
  const where = { companyId: c.id, ...(q ? { OR: [{ code: { contains: q, mode: "insensitive" as const } }, { name: { contains: q, mode: "insensitive" as const } }] } : {}) };
  const args = { where, orderBy: { code: "asc" as const }, take: 200 };
  const [rows, count] = await Promise.all(list === "gl" ? [db.glAccount.findMany(args), db.glAccount.count({ where: { companyId: c.id } })] : [db.costCentre.findMany(args), db.costCentre.count({ where: { companyId: c.id } })]);
  const required = list === "gl" ? c.glRequired : c.costCentreRequired;
  const hidden = <><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="list" value={list} /></>;

  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="GL accounts & cost centres" intro="Buyers choose these codes on each purchase order line. Finance uses them to book the invoice, and Spend analysis to sort purchases. They are not printed on the PO." error={sp.error} saved={sp.saved} />
      {companies.length > 1 && (
        <form className="flex gap-2"><input type="hidden" name="list" value={list} />
          <select name="company" defaultValue={c.id} aria-label="Company" className={cell}>{companies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <button className="rounded-md border border-slate-300 px-3 text-sm">Open</button></form>
      )}
      <nav className="flex gap-1 border-b border-slate-200">
        {(["gl", "cc"] as const).map((k) => <Link key={k} href={`/settings/codes?company=${c.id}&list=${k}`} aria-current={k === list ? "page" : undefined} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${k === list ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{LISTS[k].title}</Link>)}
      </nav>
      <form action={codeAction} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        {hidden}<input type="hidden" name="op" value="required" />
        <label className="flex flex-1 items-center gap-2"><input type="checkbox" name="required" defaultChecked={required} /> Every PO line needs a {t.one} before the PO can be submitted</label>
        <SubmitButton className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Save</SubmitButton>
      </form>
      <form action={codeAction} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
        {hidden}
        <label className="text-xs text-slate-500">Code<input name="code" required className={`${cell} mt-1 block w-28`} /></label>
        <label className="flex-1 text-xs text-slate-500">Name<input name="name" required className={`${cell} mt-1 block w-full`} /></label>
        <SubmitButton className={saveBtn}>Add {t.one}</SubmitButton>
      </form>
      <form action={codeAction} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        {hidden}<input type="hidden" name="op" value="upload" />
        <span className="w-full text-slate-600">Or upload a list from Excel: the code in the first column and the name in the second. Codes you already have are renamed, nothing is deleted.</span>
        <input type="file" name="file" accept=".xlsx,.csv" required aria-label="Excel or CSV file" className="text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-50" />
        <SubmitButton className="rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50">Upload</SubmitButton>
      </form>
      {count > 20 && (
        <form className="flex gap-2"><input type="hidden" name="company" value={c.id} /><input type="hidden" name="list" value={list} />
          <input name="q" defaultValue={q} placeholder="Search code or name…" aria-label="Search" className={`${cell} flex-1`} /><button className="rounded-md bg-slate-800 px-4 text-sm font-medium text-white">Search</button></form>
      )}
      <div className="rounded-xl border border-slate-200 bg-white">
        {rows.map((r) => (
          <form key={r.id} action={codeAction} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 last:border-0">
            {hidden}<input type="hidden" name="id" value={r.id} />
            <input name="code" defaultValue={r.code} required aria-label="Code" className={`${cell} w-28 font-mono`} />
            <input name="name" defaultValue={r.name} required aria-label="Name" className={`${cell} flex-1`} />
            <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" name="isActive" defaultChecked={r.isActive} /> Active</label>
            <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">Save</button>
          </form>
        ))}
        {!rows.length && <p className="px-4 py-8 text-center text-sm text-slate-500">{q ? "Nothing matches your search." : `No ${t.title} yet. Add the first one above, for example ${t.example}.`}</p>}
      </div>
      {rows.length === 200 && <p className="text-sm text-slate-500">The first 200 of {count} are shown. Use the search to find others.</p>}
    </div>
  );
}
