"use client";

import { useEffect, useState } from "react";
import { offerWarnings, priceAt, unitPrice, type Offer } from "@/lib/catalog-shared";
import { findForPo } from "../catalog/actions";

// Search in the catalog of the PO's supplier. It is part of the PO form, so Enter must not save the PO.
export function CatalogPicker({ companyId, supplierId, currency, onPick }: { companyId: string; supplierId: string; currency: string; onPick: (o: Offer, quantity: number) => void }) {
  const [q, setQ] = useState(""), [found, setFound] = useState<Offer[] | null>(null), [failed, setFailed] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({}), [added, setAdded] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!supplierId) return;
    let live = true;
    const timer = setTimeout(() => findForPo(companyId, supplierId, q).then((r) => { if (live) { setFound(r); setFailed(false); } }, () => { if (live) setFailed(true); }), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [companyId, supplierId, q]);
  if (!supplierId) return <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Choose a supplier at the top first. Then you see the items of its price list here.</p>;
  const noEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };
  return (
    <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3 text-sm">
      <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={noEnter} autoFocus placeholder="Name, ERP part number or supplier part number…" aria-label="Search the catalog" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
      {failed ? <p className="mt-2 text-red-700">The search did not work. Please try again.</p> : !found ? <p className="mt-2 text-slate-500">Searching…</p> : !found.length ? <p className="mt-2 text-slate-600">No items found for this supplier.</p> : (
        <ul className="mt-2 max-h-80 divide-y divide-slate-200 overflow-y-auto">
          {found.map((o) => {
            const start = Math.max(o.minQty ?? 0, o.packSize ?? 0) || 1, n = Number(qty[o.itemId] ?? start), at = priceAt(o, n), other = o.currency !== null && o.currency !== currency;
            return (
              <li key={o.itemId} className="flex flex-wrap items-start gap-3 py-2">
                <span className="min-w-52 flex-1"><span className="font-medium text-slate-900">{o.description}</span><span className="block text-xs text-slate-500">{[o.supplierPartNo, o.erpPartNo && `ERP ${o.erpPartNo}`].filter(Boolean).join(" · ")}</span>{offerWarnings(o, n).map((w) => <span key={w} className="block text-xs text-amber-700">{w}</span>)}</span>
                <span className="whitespace-nowrap tabular-nums">{at ? unitPrice(at.price, o.currency!) : "–"} / {o.unit}{at?.contract && <span className="block text-xs text-green-700">Contract {at.contract}</span>}</span>
                {other ? <span className="max-w-44 text-xs text-amber-700">Priced in {o.currency}. This PO is in {currency}.</span> : at && (
                  <span><span className="flex items-center gap-2">
                    <input type="number" min="0" step="any" value={qty[o.itemId] ?? start} onChange={(e) => setQty((x) => ({ ...x, [o.itemId]: e.target.value }))} onKeyDown={noEnter} aria-label={`Quantity of ${o.supplierPartNo}`} className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1" />
                    <button type="button" disabled={!(n > 0)} onClick={() => { onPick(o, n); setAdded((x) => ({ ...x, [o.itemId]: (x[o.itemId] ?? 0) + 1 })); }} aria-label={`Add ${o.supplierPartNo} to the PO`} className="rounded-md bg-blue-700 px-3 py-1 font-medium text-white hover:bg-blue-800 disabled:opacity-60">Add</button></span>
                    {added[o.itemId] > 0 && <span role="status" className="text-xs text-green-700">Added as a line{added[o.itemId] > 1 ? ` (${added[o.itemId]} times)` : ""}</span>}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {found?.length === 25 && <p className="mt-1 text-xs text-slate-500">The first 25 items are shown. Type more to narrow the search.</p>}
    </div>
  );
}
