import { getCurrentUser } from "@/lib/auth";
import { fileResponse } from "@/lib/files";
import { formatDate } from "@/lib/po";
import { kpiPdf } from "@/lib/kpi-pdf";
import { canViewSavings, loadKpis } from "@/lib/savings";
import { XLSX_MIME, toXlsx } from "@/lib/xlsx-write";
import { money, percent } from "../../../ui";

export async function GET(req: Request, { params }: { params: Promise<{ format: string }> }) {
  const user = await getCurrentUser(), { format } = await params;
  if (!user || !canViewSavings(user)) return new Response("Not allowed", { status: 403 });
  const f = Object.fromEntries(new URL(req.url).searchParams), k = await loadKpis(user, f.year, f.in), { s, team, rows, year } = k, c = s.currency;
  const has = [s.hasContracts, k.hasPOs, k.hasScores], extra = <T>(list: T[]) => list.filter((_, i) => has[i]);
  if (format === "xlsx") {
    const round = (n: number | null, digits = 2) => (n === null ? null : Number(n.toFixed(digits))), pct = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 10);
    const line = (name: string, role: string, x: typeof team) => [name, role, round(x.target), round(x.agreed), round(x.achieved), x.target ? pct(x.achieved / x.target) : null, ...extra([pct(x.contract), pct(x.onTime), round(x.score, 1)])];
    const data = await toXlsx(`KPIs ${year}`, [
      ["Person", "Role", `Target (${c})`, `Agreed savings (${c})`, `Achieved savings (${c})`, "Achieved, % of target", ...extra(["Spend under contract %", "On-time delivery %", "Average supplier score"])],
      ...rows.map((x) => line(x.name, x.role, x)), ...(k.everybody ? [line("Total", "", team)] : []),
    ], [28, 20, 16, 22, 22, 20, 22, 18, 22]);
    return fileResponse({ data, mime: XLSX_MIME, fileName: `kpis-${year}.xlsx` });
  }
  if (format !== "pdf") return new Response("Not found", { status: 404 });
  const share = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`), score = (v: number | null) => (v === null ? "–" : v.toFixed(1));
  const data = await kpiPdf({
    company: user.tenant.name, title: `Procurement KPIs ${year}`, subtitle: `${k.everybody ? "All buyers" : user.name}, ${c}, made on ${formatDate(new Date())}`,
    tiles: [
      { label: "Savings achieved", value: money(team.achieved, c), note: team.target ? `${percent(team.achieved, team.target)} of the ${money(team.target, c)} target` : "no target" },
      ...extra([
        { label: "Spend under contract", value: share(team.contract), note: `${money(team.covered, c)} of ${money(team.spend, c)}` },
        { label: "On-time delivery", value: share(team.onTime), note: `of ${team.delivered} delivered PO lines` },
        { label: "Average supplier score", value: team.score === null ? "–" : `${score(team.score)} / 10`, note: "from Vendor evaluation" },
      ]),
    ],
    head: ["Person", "Target", "Agreed", "Achieved", ...extra(["Under contract", "On time", "Supplier score"])],
    rows: rows.map((x) => [x.name, x.target === null ? "No target" : money(x.target, c), money(x.agreed, c), money(x.achieved, c), ...extra([share(x.contract), share(x.onTime), score(x.score)])]),
    bars: rows.map((x) => { const full = Math.max(x.target ?? 0, x.agreed, x.achieved, 1); return { agreed: x.agreed / full, achieved: x.achieved / full }; }),
    notes: ["Dark blue: achieved. Light blue: agreed, not achieved yet.", `Savings are agreed and done savings that start in ${year}: cost reduction ${money(k.sums.reduction, c)} and cost avoidance ${money(k.sums.avoidance, c)}, for 12 months each.`],
  });
  return fileResponse({ data, mime: "application/pdf", fileName: `kpis-${year}.pdf` });
}
