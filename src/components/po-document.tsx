import "server-only";
import { db } from "@/lib/db";
import { percent, taxIdName, usesSalesTax } from "@/lib/tax";
import { ALL_COUNTRIES } from "@/lib/suppliers";
import { formatDate, formatMoney, lineChanges, snapshotLine, type SnapshotLine } from "@/lib/po";

const countryName = (code: string | null) => (code ? ALL_COUNTRIES.find((c) => c.code === code)?.name ?? code : "");

export async function loadPoDocument(where: { id: string; tenantId: string } | { ackToken: string }) {
  const po = await db.purchaseOrder.findFirst({
    where,
    include: {
      company: true, paymentTerm: true, buyer: true,
      supplier: { include: { contacts: { where: { isPrimary: true }, take: 1 } } },
      lines: { orderBy: { lineNo: "asc" }, include: { category: true } },
    },
  });
  if (!po) return null;
  const prev = po.version > 1
    ? await db.purchaseOrderRevision.findUnique({ where: { poId_version: { poId: po.id, version: po.version - 1 } } })
    : null;
  let terms = po.termsText;
  if (!terms && !["SENT", "ACKNOWLEDGED", "CLOSED"].includes(po.status)) {
    if (po.termsTemplateId) terms = (await db.termsTemplate.findFirst({ where: { id: po.termsTemplateId } }))?.body ?? null;
  }
  return { po, previous: (prev?.snapshot as SnapshotLine[] | undefined) ?? null, terms };
}

type Doc = NonNullable<Awaited<ReturnType<typeof loadPoDocument>>>;

export function PoDocument({ doc }: { doc: Doc }) {
  const { po, previous, terms } = doc;
  const c = po.company, s = po.supplier, usa = usesSalesTax(c.countryCode);
  const { marks, deleted } = lineChanges(po.lines.map(snapshotLine), previous);
  const totalWeight = po.lines.reduce((n, l) => n + Number(l.quantity) * Number(l.unitWeightKg ?? 0), 0);
  const addr = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join("\n");
  const logo = c.logo && c.logoMime ? `data:${c.logoMime};base64,${Buffer.from(c.logo).toString("base64")}` : null;
  const draft = ["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(po.status);

  return (
    <article className="po-doc mx-auto max-w-[210mm] bg-white p-8 text-[12px] leading-snug text-slate-900">
      {draft && <p className="mb-3 rounded bg-amber-50 px-3 py-1 text-center text-xs font-semibold uppercase tracking-wide text-amber-700">Draft – not yet issued</p>}
      <header className="flex items-start justify-between gap-6 border-b-2 border-slate-800 pb-4">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element -- stored logo as data URL */}
          {logo ? <img src={logo} alt={c.name} className="h-14 max-w-56 object-contain" /> : <p className="text-lg font-bold">{c.name}</p>}
        </div>
        <div className="text-right">
          <h1 className="text-xl font-bold tracking-wide">PURCHASE ORDER</h1>
          <p className="text-base font-semibold">{po.number}</p>
          <p>Version {po.version} · {formatDate(po.orderDate)}</p>
        </div>
      </header>

      <section className="mt-4 grid grid-cols-2 gap-6">
        <div>
          <h2 className="text-[10px] font-semibold uppercase text-slate-500">Supplier</h2>
          <p className="font-semibold">{s.name}</p>
          <p className="whitespace-pre-line">{addr(s.addressLine1, s.addressLine2, [s.postalCode, s.city].filter(Boolean).join(" "), countryName(s.countryCode))}</p>
          <p className="mt-1">Supplier no.: {s.erpNumber || s.number}{s.vatNumber && ` · ${taxIdName(s.countryCode ?? "")} ${s.vatNumber}`}</p>
          {s.contacts[0] && <p>Attn: {s.contacts[0].name}{s.contacts[0].email && ` · ${s.contacts[0].email}`}</p>}
        </div>
        <div>
          <h2 className="text-[10px] font-semibold uppercase text-slate-500">Buyer</h2>
          <p className="font-semibold">{c.legalName || c.name}</p>
          <p className="whitespace-pre-line">{addr(c.addressLine1, c.addressLine2, [c.postalCode, c.city].filter(Boolean).join(" "), countryName(c.countryCode))}</p>
          <p className="mt-1">{[c.vatNumber && `${taxIdName(c.countryCode)} ${c.vatNumber}`, c.companyRegNo && `Reg. ${c.companyRegNo}`].filter(Boolean).join(" · ")}</p>
        </div>
      </section>

      <section className="mt-4 grid grid-cols-2 gap-6">
        <div>
          <h2 className="text-[10px] font-semibold uppercase text-slate-500">Deliver to</h2>
          <p className="whitespace-pre-line">{po.shipTo || addr(c.legalName || c.name, c.addressLine1, [c.postalCode, c.city].filter(Boolean).join(" "))}</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3">
          {([
            ["Buyer", [po.buyer.name, po.buyer.email, po.buyerPhone].filter(Boolean).join(" · ")],
            ["Supplier quote", [po.quoteNo, formatDate(po.quoteDate)].filter(Boolean).join(" of ")],
            ["Confirm order by", formatDate(po.ackDueDate)],
            ["Incoterms 2020", [po.incoterm, po.incotermPlace].filter(Boolean).join(" ")],
            ["Freight by", po.freightBy ? (po.freightBy === "SUPPLIER" ? "Supplier" : "Buyer") : ""],
            ["Payment terms", po.paymentTerm?.name ?? ""],
            ["Currency", po.currencyCode],
            ["Project / SO", po.projectNo ?? ""],
          ] as const).filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </section>

      <table className="mt-5 w-full border-collapse">
        <thead>
          <tr className="border-y border-slate-800 text-left text-[10px] uppercase">
            <th className="py-1 pr-2">Line</th><th className="pr-2">Item / description</th><th className="pr-2 text-right">Qty</th>
            <th className="pr-2 text-right">Unit price</th><th className="pr-2 text-right">Amount</th><th className="pr-2">Delivery</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((l) => (
            <tr key={l.id} className="border-b border-slate-200 align-top">
              <td className="py-1.5 pr-2 font-semibold">{l.lineNo}{marks.get(l.lineNo) && <span className="ml-1 rounded bg-slate-800 px-1 text-[10px] text-white">{marks.get(l.lineNo)}</span>}</td>
              <td className="py-1.5 pr-2">
                {l.itemNo && <p className="font-semibold">{l.itemNo}{l.itemRevision && ` rev. ${l.itemRevision}`}</p>}
                <p>{l.description}</p>
                <p className="text-[11px] text-slate-600">
                  {[l.supplierPartNo && `Your part no.: ${l.supplierPartNo}`, l.drawingRefs && `Drawing: ${l.drawingRefs}`, l.material && `Material: ${l.material}`,
                    l.unitWeightKg != null && `Weight: ${Number(l.unitWeightKg)} kg/unit, ${(Number(l.unitWeightKg) * Number(l.quantity)).toLocaleString("en-GB")} kg total`,
                    l.projectNo && `Project/SO: ${l.projectNo}`, l.category && `Category: ${l.category.code}`, usa && (Number(l.taxRate) ? `Sales tax ${percent(l.taxRate)}` : l.taxCodeId && "No sales tax")].filter(Boolean).join(" · ")}
                </p>
              </td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right">{Number(l.quantity).toLocaleString("en-GB")} {l.uom}</td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right">{Number(l.unitPrice).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}</td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right">{Number(l.lineTotal).toLocaleString("en-GB", { minimumFractionDigits: 2 })}</td>
              <td className="whitespace-nowrap py-1.5 pr-2">{formatDate(l.dueDate)}</td>
            </tr>
          ))}
          {deleted.map((l) => (
            <tr key={`d${l.lineNo}`} className="border-b border-slate-200 align-top text-slate-400">
              <td className="py-1.5 pr-2 font-semibold">{l.lineNo}<span className="ml-1 rounded bg-slate-500 px-1 text-[10px] text-white">D</span></td>
              <td className="py-1.5 pr-2 line-through">{[l.itemNo, l.description].filter(Boolean).join(" – ")}</td>
              <td colSpan={4} className="py-1.5 pr-2">Deleted in version {po.version}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(marks.size > 0 || deleted.length > 0) && <p className="mt-1 text-[10px] text-slate-500">Changes since version {po.version - 1}: A = added, C = changed, D = deleted.</p>}

      <dl className="ml-auto mt-3 w-64 space-y-0.5">
        <div className="flex justify-between"><dt>{usa ? "Without tax" : "Net"}</dt><dd>{formatMoney(po.netTotal, po.currencyCode)}</dd></div>
        <div className="flex justify-between"><dt>{usa ? "Estimated sales tax" : "Tax"}</dt><dd>{formatMoney(po.taxTotal, po.currencyCode)}</dd></div>
        <div className="flex justify-between border-t border-slate-800 pt-0.5 font-bold"><dt>Total</dt><dd>{formatMoney(po.grossTotal, po.currencyCode)}</dd></div>
        {totalWeight > 0 && <div className="flex justify-between text-[11px] text-slate-600"><dt>Total weight</dt><dd>{totalWeight.toLocaleString("en-GB")} kg</dd></div>}
      </dl>

      {po.notes && <section className="mt-4"><h2 className="text-[10px] font-semibold uppercase text-slate-500">Notes</h2><p className="whitespace-pre-line">{po.notes}</p></section>}
      {po.ackAt && <p className="mt-4 text-[11px] text-slate-600">Acknowledged {formatDate(po.ackAt)} by {po.ackByName}{po.ackNote && `: ${po.ackNote}`}</p>}
      <footer className="mt-6 border-t border-slate-300 pt-2 text-[10px] text-slate-500">
        {[c.legalName || c.name, c.phone, c.email, c.website].filter(Boolean).join(" · ")}. Please quote {po.number} on all delivery notes and invoices.
      </footer>
      {terms && (
        <section className="mt-8 break-before-page">
          <h2 className="text-sm font-bold">Terms & Conditions of Purchase</h2>
          <p className="mt-2 whitespace-pre-line text-[10px] leading-relaxed">{terms}</p>
        </section>
      )}
    </article>
  );
}
