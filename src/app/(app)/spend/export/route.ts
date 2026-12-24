import { getCurrentUser } from "@/lib/auth";
import { KIND_LABEL, applyFilter, canViewSpend, loadSpend } from "@/lib/spend";
import { fileResponse } from "@/lib/files";
import { formatDate } from "@/lib/po";
import { regionOf } from "@/lib/suppliers";
import { XLSX_MIME, toXlsx } from "@/lib/xlsx-write";

// Every purchase that matches the filters, one per row, ready for a pivot table.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !canViewSpend(user)) return new Response("Not allowed", { status: 403 });
  const f = Object.fromEntries(new URL(req.url).searchParams), s = await loadSpend(user, f.in), r = applyFilter(s, f);
  const company = new Map(s.companies.map((c) => [c.id, c.name]));
  const round = (n: number) => Math.round(n * 100) / 100;
  const rows = [...r.lines].sort((a, b) => a.date.getTime() - b.date.getTime()).map((l) => {
    const sup = s.supplier.get(l.supplierId), cat = l.categoryId ? s.category.get(l.categoryId) : null;
    return [
      formatDate(l.date), sup?.number ?? null, sup?.name ?? null, sup?.countryCode ?? null, sup?.countryCode ? regionOf(sup.countryCode) : null, sup?.countryCode ? (s.lowCost.has(sup.countryCode) ? "Yes" : "No") : null,
      cat?.code ?? null, cat?.name ?? "Not sorted", cat?.kind ? KIND_LABEL[cat.kind] : null, l.itemNo, l.description, l.quantity, round(l.amount), l.currency, round(l.value),
      l.gl, l.costCentre, l.department, l.termId ? s.terms.get(l.termId)?.name ?? null : null, l.underContract ? "Yes" : "No", l.poNo, l.invoiceNo, l.buyerId ? s.buyers.get(l.buyerId) ?? null : null, company.get(l.companyId) ?? null, l.source === "po" ? "PO in this app" : "Uploaded file",
    ];
  });
  const data = await toXlsx("Spend", [
    ["Date", "Supplier number", "Supplier", "Country", "Region", "Low cost country", "Category code", "Category", "Direct or indirect", "Item number", "Description", "Quantity", "Amount", "Currency", `Amount in ${s.currency}`,
      "GL account", "Cost centre", "Department", "Payment terms", "Under contract", "PO number", "Invoice number", "Buyer", "Company", "Source"],
    ...rows,
  ], [12, 14, 32, 8, 16, 14, 12, 22, 14, 16, 36, 10, 14, 9, 16, 12, 12, 16, 18, 13, 14, 16, 18, 20, 16]);
  return fileResponse({ data, mime: XLSX_MIME, fileName: `spend-${r.label.replace(" ", "-")}.xlsx` });
}
