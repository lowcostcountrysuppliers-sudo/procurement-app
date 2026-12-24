import { getCurrentUser } from "@/lib/auth";
import { fileResponse } from "@/lib/files";
import { formatDate } from "@/lib/po";
import { STEP_LABEL, TYPE_LABEL, canViewSavings, loadSavings } from "@/lib/savings";
import { XLSX_MIME, toXlsx } from "@/lib/xlsx-write";

// The savings of one year, dropped ones included, with the amounts in the shown currency.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !canViewSavings(user)) return new Response("Not allowed", { status: 403 });
  const f = Object.fromEntries(new URL(req.url).searchParams), { s, savings } = await loadSavings(user, f.in), year = Number(f.year) || new Date().getUTCFullYear();
  const round = (n: number) => Math.round(n * 100) / 100, num = (v: unknown) => (v === null ? null : Number(v));
  const rows = savings.filter((x) => x.year === year && (!f.person || x.ownerId === f.person));
  const data = await toXlsx(`Savings ${year}`, [
    ["Saving", "Person", "Kind", "Step", "Supplier", "Category", "Item number", "Old or asked price", "New price", "Currency", "Quantity per year", "Valid from", `Expected per year (${s.currency})`, `Achieved (${s.currency})`, "How achieved is known", "Notes"],
    ...rows.map((x) => [x.title, x.owner.name, TYPE_LABEL[x.type], STEP_LABEL[x.step], x.supplier?.name ?? null, x.category?.name ?? null, x.itemNo, num(x.oldPrice), num(x.newPrice), x.currencyCode, num(x.yearlyQty), formatDate(x.startsOn), round(x.expectedShown), x.achievedShown === null ? null : round(x.achievedShown), x.achievedShown === null ? null : x.auto ? "Calculated from purchases" : x.achieved !== null ? "Entered by hand" : "Not entered yet", x.note]),
  ], [40, 20, 16, 12, 30, 22, 16, 16, 12, 9, 16, 12, 20, 16, 24, 50]);
  return fileResponse({ data, mime: XLSX_MIME, fileName: `savings-${year}.xlsx` });
}
