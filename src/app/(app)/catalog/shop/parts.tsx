import Link from "next/link";
import { priceAt, startQty, unitPrice, type Offer } from "@/lib/catalog-shared";
import { AddToBasket } from "../add-to-basket";
import { Picture } from "../picture";
import { num } from "../ui";
import { CompareTick } from "./compare-ticks";

export const Preferred = ({ className = "" }: { className?: string }) => <span title="Your company prefers to buy this one" className={`whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ${className}`}>★ Preferred</span>;
export const Contract = () => <span title="The price is agreed in a contract with the supplier" className="whitespace-nowrap rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">Contract</span>;

export const facts = (o: Offer) => [
  o.minQty && `Minimum ${num(o.minQty)}`, o.packSize && `Packs of ${num(o.packSize)}`, ...(o.contract ? [] : o.breaks.slice(0, 1).map((b) => `From ${num(b.qty)}: ${unitPrice(b.price, o.currency!)}`)), o.leadTimeDays && `${o.leadTimeDays} day${o.leadTimeDays === 1 ? "" : "s"}`,
].filter(Boolean).join(" · ");

export function ProductCard({ o }: { o: Offer }) {
  const start = startQty(o), p = priceAt(o, start), href = `/catalog/shop/${o.itemId}`;
  return (
    <li className="flex flex-col rounded-2xl border border-slate-200 bg-white p-3.5">
      <Link href={href} className="relative block" tabIndex={-1} aria-hidden><Picture src={o.imageUrl} name={o.description} className="h-32 w-full" />{o.preferred && <Preferred className="absolute left-2 top-2" />}</Link>
      <Link href={href} className="mt-2.5 line-clamp-2 font-semibold leading-snug text-slate-900 hover:underline">{o.description}</Link>
      <p className="mt-0.5 truncate text-xs text-slate-500" title={`${o.supplierName} · ${o.supplierPartNo}`}>{o.supplierName} · {o.supplierPartNo}</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">{p ? <><span className="text-xl font-bold tabular-nums text-slate-900">{unitPrice(p.price, o.currency!)}</span><span className="text-sm text-slate-500">/ {o.unit}</span></> : <span className="text-sm text-amber-700">No price</span>}{p?.contract && <Contract />}</p>
      <p className="mb-2.5 mt-0.5 min-h-4 text-xs text-slate-500">{facts(o)}</p>
      <div className="mt-auto space-y-2">{p && <AddToBasket itemId={o.itemId} label={o.description} start={start} unit={o.unit} wide />}<CompareTick id={o.itemId} name={o.description} /></div>
    </li>
  );
}
