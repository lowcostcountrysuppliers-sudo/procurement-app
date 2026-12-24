import { getCurrentUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { accountsZip, claimFilter, claimsXlsx, claimWhere, NEW_FOR_ACCOUNTS } from "@/lib/expense-export";
import { expenseAccess, expensesOn } from "@/lib/expenses";
import { fileResponse } from "@/lib/files";
import { XLSX_MIME } from "@/lib/xlsx-write";

const day = (d: Date) => d.toISOString().slice(0, 10);
async function allowed(finance: boolean) {
  const user = await getCurrentUser();
  if (!user || !expensesOn(user)) return null;
  const access = await expenseAccess(user);
  return (finance ? access.finance : access.viewAll) ? { user, access } : null;
}

// The list on the screen as Excel, or an earlier export once more. Changes nothing.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, batch = q.get("batch"), a = await allowed(!!batch);
  if (!a) return new Response("Not allowed", { status: 403 });
  const { companyId } = a.access;
  if (batch) {
    const at = new Date(batch);
    if (Number.isNaN(at.getTime()) || !(await db.expenseClaim.count({ where: { companyId, exportedAt: at } }))) return new Response("Not found", { status: 404 });
    const name = `expenses-${day(at)}`;
    return fileResponse({ data: await accountsZip({ companyId, exportedAt: at }, name), mime: "application/zip", fileName: `${name}.zip` });
  }
  const { xlsx } = await claimsXlsx(claimWhere(companyId, claimFilter(Object.fromEntries(q))), false);
  return fileResponse({ data: xlsx, mime: XLSX_MIME, fileName: `expenses-${day(new Date())}.xlsx` });
}

// New approved claims: marks them as exported, so the next export does not contain them again.
export async function POST(req: Request) {
  const site = req.headers.get("sec-fetch-site"), a = await allowed(true);
  if (!a || (site && site !== "same-origin")) return new Response("Not allowed", { status: 403 });
  const { companyId } = a.access, at = new Date();
  const { count } = await db.expenseClaim.updateMany({ where: { companyId, ...NEW_FOR_ACCOUNTS }, data: { exportedAt: at } });
  if (!count) return new Response(null, { status: 303, headers: { Location: `/expenses/claims?error=${encodeURIComponent("There are no new claims to export.")}` } });
  const name = `expenses-${day(at)}`;
  try {
    const data = await accountsZip({ companyId, exportedAt: at }, name);
    await audit({ tenantId: a.user.tenantId, userId: a.user.id, action: "expense.exported", entityType: "ExpenseClaim", details: { claims: count } });
    return fileResponse({ data, mime: "application/zip", fileName: `${name}.zip` });
  } catch (e) {
    await db.expenseClaim.updateMany({ where: { companyId, exportedAt: at }, data: { exportedAt: null } });
    throw e;
  }
}
