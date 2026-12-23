import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canViewContracts, contractVisibleWhere } from "@/lib/contracts";
import type { Prisma } from "@/generated/prisma/client";
import { compareText } from "@/lib/contract-files";
import { formatDate } from "@/lib/po";

export default async function ComparePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ a?: string; b?: string }> }) {
  const user = await requireUser();
  if (!canViewContracts(user)) notFound();
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.contract.findFirst({ where: { id, tenantId: user.tenantId, AND: [(await contractVisibleWhere(user)) as Prisma.ContractWhereInput] }, include: { versions: { orderBy: { versionNo: "asc" }, select: { versionNo: true, text: true, byName: true, createdAt: true } } } });
  if (!c) notFound();
  const withText = c.versions.filter((v) => v.text);
  const b = withText.find((v) => v.versionNo === Number(sp.b)) ?? withText.at(-1);
  const a = withText.find((v) => v.versionNo === Number(sp.a)) ?? withText.filter((v) => b && v.versionNo < b.versionNo).at(-1);
  const result = a && b ? compareText(a.text!, b.text!) : null;
  return (
    <div className="max-w-4xl space-y-4">
      <Link href={`/contracts/${id}`} className="text-sm text-blue-700 hover:underline">← {c.number} {c.name}</Link>
      <h1 className="text-2xl font-semibold text-slate-900">What changed</h1>
      <form className="flex flex-wrap items-center gap-2 text-sm">
        Compare <select name="a" defaultValue={a?.versionNo} className="rounded-md border border-slate-300 px-2 py-1">{withText.map((v) => <option key={v.versionNo} value={v.versionNo}>v{v.versionNo} · {v.byName}</option>)}</select>
        with <select name="b" defaultValue={b?.versionNo} className="rounded-md border border-slate-300 px-2 py-1">{withText.map((v) => <option key={v.versionNo} value={v.versionNo}>v{v.versionNo} · {v.byName}</option>)}</select>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1 hover:bg-slate-50">Compare</button>
      </form>
      {!result ? <p className="text-slate-600">Two versions with text (Word or template) are needed to compare. PDF versions cannot be compared.</p> : (
        <>
          <p className="text-sm text-slate-600">
            v{a!.versionNo} ({a!.byName}, {formatDate(a!.createdAt)}) → v{b!.versionNo} ({b!.byName}, {formatDate(b!.createdAt)}):{" "}
            <span className="rounded bg-green-100 px-1 text-green-800">{result.added} words added</span>{" "}
            <span className="rounded bg-red-100 px-1 text-red-800">{result.removed} words removed</span>
          </p>
          <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-6 font-serif text-[15px] leading-relaxed text-slate-900">
            {result.parts.map((p, i) => p.kind === "added" ? <ins key={i} className="bg-green-100 text-green-900 no-underline">{p.text}</ins>
              : p.kind === "removed" ? <del key={i} className="bg-red-100 text-red-800">{p.text}</del> : <span key={i}>{p.text}</span>)}
          </div>
        </>
      )}
    </div>
  );
}
