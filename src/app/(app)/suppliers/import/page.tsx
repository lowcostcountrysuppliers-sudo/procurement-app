import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { ImportForm } from "./import-form";

export default async function ImportSuppliersPage() {
  const user = await requireUser();
  if (!hasPermission(user, "supplier.manage")) return <p className="text-slate-600">You do not have permission to import suppliers.</p>;
  return (
    <div className="max-w-3xl space-y-4">
      <Link href="/suppliers" className="text-sm text-blue-700 hover:underline">← Supplier Master</Link>
      <h1 className="text-2xl font-semibold text-slate-900">Import suppliers</h1>
      <ol className="list-decimal space-y-1 rounded-xl border border-slate-200 bg-white p-5 pl-10 text-sm text-slate-700">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download, not a page */}
        <li><a href="/suppliers/template" className="font-medium text-blue-700 hover:underline">Download the CSV template</a> and open it in Excel.</li>
        <li>Fill one supplier per row. Only <b>Name</b> is required. Country is a 2-letter code (GB, DE, TR, US), payment terms a code such as NET30.</li>
        <li>In Excel choose <i>File → Save as → CSV UTF-8</i>, then upload the file below.</li>
      </ol>
      <p className="text-sm text-slate-500">The whole file is checked first. If any row has a problem, nothing is imported and you see which rows to fix.</p>
      <ImportForm />
    </div>
  );
}
