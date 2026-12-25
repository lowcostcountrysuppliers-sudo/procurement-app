import Link from "next/link";
import { INVOICE_STATUS, type InvoiceStatusKey } from "@/lib/invoice-match";
import type { InvoiceAccess } from "@/lib/invoices";

export { card, field, Notice, primary, secondary } from "../expenses/ui";
export { qty } from "../goods-receipt/ui";

export function InvoiceHeader({ access, active, intro, children }: { access: InvoiceAccess; active: "all" | "pay" | "search" | "settings"; intro: string; children?: React.ReactNode }) {
  const tabs = [["all", "/invoices", "All invoices", true], ["pay", "/invoices/pay", "To pay", access.finance], ["search", "/invoices/search", "Search", true], ["settings", "/invoices/settings", "Settings", access.finance]] as const;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight text-slate-900">Invoices</h1><p className="text-sm text-slate-600">{intro}</p></div>
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
      <nav className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
        {tabs.filter((t) => t[3]).map(([key, href, label]) => <Link key={key} href={href} aria-current={key === active ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${key === active ? "border-blue-700 text-blue-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{label}</Link>)}
      </nav>
    </div>
  );
}

const TONE = { slate: "bg-slate-100 text-slate-700", red: "bg-red-50 text-red-700", amber: "bg-amber-50 text-amber-800", blue: "bg-blue-50 text-blue-800", green: "bg-green-50 text-green-700" };
export function Badge({ status, text }: { status: InvoiceStatusKey; text?: string | null }) {
  const s = INVOICE_STATUS[status];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${text === "Possible double" ? TONE.red : TONE[s.tone]}`}>{text ?? s.label}</span>;
}

// The PDF or photo of the invoice beside the numbers.
export function Paper({ invoiceId, file }: { invoiceId: string; file: { id: string; mime: string; fileName: string } }) {
  const src = `/invoices/${invoiceId}/file/${file.id}`;
  return (
    <figure className="overflow-hidden rounded-2xl border border-slate-600 bg-slate-600">
      <figcaption className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-white"><span className="truncate font-semibold">{file.fileName}</span><a href={src} target="_blank" rel="noreferrer" className="shrink-0 hover:underline">Open large</a></figcaption>
      {file.mime === "application/pdf"
        ? <iframe src={`${src}#navpanes=0&view=FitH`} title={`Invoice ${file.fileName}`} className="h-[75vh] w-full bg-white" />
        // eslint-disable-next-line @next/next/no-img-element -- private file behind a permission check, not a static asset
        : <img src={src} alt={`Invoice ${file.fileName}`} className="max-h-[75vh] w-full bg-white object-contain" />}
    </figure>
  );
}
