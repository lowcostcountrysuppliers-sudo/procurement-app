import { getCurrentUser } from "@/lib/auth";
import { fileResponse } from "@/lib/files";
import { canManageSpend } from "@/lib/spend";
import { FIELDS } from "@/lib/spend-parse";
import { XLSX_MIME, toXlsx, type Cell } from "@/lib/xlsx-write";

// An Excel file with all headings and one example row.
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !canManageSpend(user)) return new Response("Not allowed", { status: 403 });
  const example: Record<(typeof FIELDS)[number]["key"], Cell> = {
    supplier: "Example Castings Ltd", date: new Date("2026-01-31"), amount: 1250.5, currency: "EUR", supplierNumber: "V10023", country: "GB", category: "Raw material", description: "Delete this example row", itemNo: "4711",
    materialGroup: "M10", quantity: 100, glCode: "5000", costCentre: "200", department: "Production", invoiceNo: "INV-1001", poNo: "4500001234", paymentTerm: "30 days net", buyer: "Jane Smith",
  };
  const data = await toXlsx("Purchases", [FIELDS.map((f) => f.label), FIELDS.map((f) => example[f.key])], FIELDS.map((f) => Math.max(14, f.label.length + 3)));
  return fileResponse({ data, mime: XLSX_MIME, fileName: "purchases-template.xlsx" });
}
