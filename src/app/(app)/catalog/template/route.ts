import { getCurrentUser } from "@/lib/auth";
import { fileResponse } from "@/lib/files";
import { canUseCatalog } from "@/lib/catalog";
import { XLSX_MIME, toXlsx, type Cell } from "@/lib/xlsx-write";

// An Excel file with all headings and one example row.
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canUseCatalog(user)) return new Response("Not allowed", { status: 403 });
  const columns: [string, Cell][] = [
    ["Supplier part number", "AB-1020"], ["ERP part number", "100234"], ["Description", "Hex bolt M10 x 50, zinc plated (delete this example row)"], ["Unit price", 0.42], ["Currency", "EUR"], ["Unit", "pcs"],
    ["Price from 1,000 pcs", 0.38], ["Price from 5,000 pcs", 0.35], ["Minimum order quantity", 100], ["Pack size", 50], ["Delivery time (days)", 14], ["Category", "Raw material"], ["Manufacturer", "Example Bolts"], ["Manufacturer part number", "1148234"],
    ["Price valid from", null], ["Price valid until", null], ["Link", null], ["Picture", null],
  ];
  const data = await toXlsx("Price list", [columns.map((c) => c[0]), columns.map((c) => c[1])], columns.map((c) => Math.max(14, c[0].length + 3)));
  return fileResponse({ data, mime: XLSX_MIME, fileName: "price-list-template.xlsx" });
}
