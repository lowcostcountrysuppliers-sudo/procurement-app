import "server-only";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { addMonths, today } from "@/lib/subscription";
import { xeroPlacesUsed } from "@/lib/xero";

// Usage figures for the platform owner: counts only, never the content of a customer's documents.
export const USAGE_METRICS = [
  { key: "users", name: "People who used the app" },
  { key: "logins", name: "Sign-ins" },
  { key: "suppliers", name: "Suppliers added" },
  { key: "pos", name: "Purchase orders created" },
  { key: "requests", name: "Catalog requests sent" },
  { key: "contracts", name: "Contracts created" },
  { key: "evaluations", name: "Supplier evaluations started" },
  { key: "uploads", name: "Purchase files uploaded" },
  { key: "receipts", name: "Deliveries received" },
  { key: "invoices", name: "Supplier invoices added" },
  { key: "tickets", name: "Tickets opened" },
  { key: "expenses", name: "Expenses added" },
  { key: "approvals", name: "Approval decisions" },
] as const;
type Metric = (typeof USAGE_METRICS)[number]["key"];

// Audit entries that mean a person really used the app (not a failed sign-in, not the owner's work in this panel).
const REAL_USE = Prisma.sql`"userId" IS NOT NULL AND action <> 'user.login_failed' AND action NOT LIKE 'platform.%'`;

// Counts per month for the last n months (this month last), for one customer or for all together.
export async function monthlyUsage(tenantId?: string, n = 6) {
  const now = today();
  const from = addMonths(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), 1 - n);
  const only = tenantId ? Prisma.sql`AND "tenantId" = ${tenantId}` : Prisma.empty;
  const rows = await db.$queryRaw<{ metric: Metric; month: string; n: number }[]>`
    SELECT 'users' AS metric, to_char("createdAt", 'YYYY-MM') AS month, count(DISTINCT "userId")::int AS n FROM "AuditLog" WHERE "createdAt" >= ${from} AND ${REAL_USE} ${only} GROUP BY 2
    UNION ALL SELECT 'logins', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "AuditLog" WHERE "createdAt" >= ${from} AND action IN ('user.login', 'tenant.signup') ${only} GROUP BY 2
    UNION ALL SELECT 'suppliers', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "Supplier" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'pos', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "PurchaseOrder" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'requests', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "PurchaseRequest" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'contracts', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "Contract" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'evaluations', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "SupplierEvaluation" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'uploads', to_char("savedAt", 'YYYY-MM'), count(*)::int FROM "SpendImport" WHERE "savedAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'receipts', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "GoodsReceipt" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'invoices', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "Invoice" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'tickets', to_char("openedAt", 'YYYY-MM'), count(*)::int FROM "Ticket" WHERE "openedAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'expenses', to_char("createdAt", 'YYYY-MM'), count(*)::int FROM "Expense" WHERE "createdAt" >= ${from} ${only} GROUP BY 2
    UNION ALL SELECT 'approvals', to_char("decidedAt", 'YYYY-MM'), count(*)::int FROM "ApprovalTask" WHERE "decidedAt" >= ${from} AND "decidedById" IS NOT NULL ${only} GROUP BY 2`;
  const months = Array.from({ length: n }, (_, i) => addMonths(from, i).toISOString().slice(0, 7));
  return { months, get: (metric: Metric, month: string) => rows.find((r) => r.metric === metric && r.month === month)?.n ?? 0 };
}

// People who used the app in the last 30 days.
export async function recentUserIds(tenantId?: string) {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db.$queryRaw<{ userId: string }[]>`SELECT DISTINCT "userId" FROM "AuditLog" WHERE "createdAt" >= ${since} AND ${REAL_USE} ${tenantId ? Prisma.sql`AND "tenantId" = ${tenantId}` : Prisma.empty}`;
  return new Set(rows.map((r) => r.userId));
}

// Bytes of uploaded files (PO attachments, contract versions, evaluation files, proofs of savings and receipts) per customer.
export async function storageByTenant() {
  const rows = await db.$queryRaw<{ tenantId: string; bytes: number }[]>`
    SELECT "tenantId", sum(size)::float8 AS bytes FROM (
      SELECT p."tenantId", a.size FROM "PoAttachment" a JOIN "PurchaseOrder" p ON p.id = a."poId"
      UNION ALL SELECT c."tenantId", coalesce(v.size, 0) FROM "ContractVersion" v JOIN "Contract" c ON c.id = v."contractId"
      UNION ALL SELECT e."tenantId", coalesce(s."fileSize", 0) FROM "EvaluationScore" s JOIN "SupplierEvaluation" e ON e.id = s."evaluationId"
      UNION ALL SELECT v."tenantId", f.size FROM "SavingFile" f JOIN "Saving" v ON v.id = f."savingId"
      UNION ALL SELECT g."tenantId", f.size FROM "GoodsReceiptFile" f JOIN "GoodsReceipt" g ON g.id = f."receiptId"
      UNION ALL SELECT i."tenantId", f.size FROM "InvoiceFile" f JOIN "Invoice" i ON i.id = f."invoiceId"
      UNION ALL SELECT x."tenantId", f.size FROM "ExpenseFile" f JOIN "Expense" x ON x.id = f."expenseId"
      UNION ALL SELECT t."tenantId", f.size FROM "TicketFile" f JOIN "Ticket" t ON t.id = f."ticketId"
    ) f GROUP BY 1`;
  return new Map(rows.map((r) => [r.tenantId, r.bytes]));
}
export const formatMb = (bytes: number) => (bytes ? `${Math.max(0.1, bytes / 1_048_576).toFixed(1)} MB` : "–");

// The links to other programs: how many customers use them, and what does not work.
export async function integrationUse() {
  const [microsoft, teams, silent, xero, broken, notSent, quickbooks, qbBroken, qbNotSent, claims, qbClaims] = await Promise.all([
    db.tenant.count({ where: { msTenantId: { not: null }, NOT: { modulesOff: { has: "microsoft" } } } }),
    db.teamsChannel.groupBy({ by: ["tenantId"], where: { tenant: { NOT: { modulesOff: { has: "microsoft" } } } } }),
    db.teamsChannel.count({ where: { failedAt: { not: null }, tenant: { NOT: { modulesOff: { has: "microsoft" } } } } }),
    xeroPlacesUsed(), db.xeroLink.count({ where: { brokenAt: { not: null }, refreshToken: { not: null } } }),
    db.invoice.count({ where: { booksError: { not: null }, company: { xeroLink: { is: { refreshToken: { not: null } } } } } }),
    db.quickbooksLink.count({ where: { refreshToken: { not: null } } }), db.quickbooksLink.count({ where: { brokenAt: { not: null }, refreshToken: { not: null } } }),
    db.invoice.count({ where: { booksError: { not: null }, company: { quickbooksLink: { is: { refreshToken: { not: null } } } } } }),
    db.expenseClaim.count({ where: { booksError: { not: null }, company: { xeroLink: { is: { refreshToken: { not: null } } } } } }),
    db.expenseClaim.count({ where: { booksError: { not: null }, company: { quickbooksLink: { is: { refreshToken: { not: null } } } } } }),
  ]);
  return { microsoft, teams: teams.length, silent, xero, broken, notSent, quickbooks, qbBroken, qbNotSent, claims, qbClaims };
}

// How many customers used each module in the last 30 days.
export async function moduleUse() {
  const createdAt = { gte: new Date(Date.now() - 30 * 86_400_000) };
  const [pos, contracts, evaluations, uploads, expenses, catalog, invoices, receipts, tickets] = await Promise.all([
    db.purchaseOrder.groupBy({ by: ["tenantId"], where: { createdAt } }),
    db.contract.groupBy({ by: ["tenantId"], where: { createdAt } }),
    db.supplierEvaluation.groupBy({ by: ["tenantId"], where: { createdAt } }),
    db.spendImport.groupBy({ by: ["tenantId"], where: { savedAt: createdAt } }),
    db.expense.groupBy({ by: ["tenantId"], where: { createdAt } }),
    db.catalogItem.groupBy({ by: ["tenantId"], where: { updatedAt: createdAt } }),
    db.invoice.groupBy({ by: ["tenantId"], where: { createdAt } }),
    db.goodsReceipt.groupBy({ by: ["tenantId"], where: { createdAt } }),
    db.ticket.groupBy({ by: ["tenantId"], where: { openedAt: createdAt } }),
  ]);
  return { purchase_orders: pos.length, contracts: contracts.length, evaluations: evaluations.length, spend: uploads.length, expenses: expenses.length, catalog: catalog.length, invoices: new Set([...invoices, ...receipts].map((x) => x.tenantId)).size, tickets: tickets.length };
}
