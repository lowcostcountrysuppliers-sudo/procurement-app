import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { hasPermission, type CurrentUser } from "@/lib/auth";
import type { ContractStatus, Prisma } from "@/generated/prisma/client";

export const CONTRACT_STATUSES = ["DRAFT", "PENDING_APPROVAL", "REJECTED", "NEGOTIATION", "APPROVED", "ACTIVE", "ENDED", "TERMINATED"] as const;
export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  DRAFT: "Draft", PENDING_APPROVAL: "In approval", REJECTED: "Rejected", NEGOTIATION: "With supplier / Legal",
  APPROVED: "Approved, ready to sign", ACTIVE: "Active", ENDED: "Ended", TERMINATED: "Terminated",
};
export const CONTRACT_STATUS_STYLE: Record<ContractStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700", PENDING_APPROVAL: "bg-amber-50 text-amber-800", REJECTED: "bg-red-50 text-red-700",
  NEGOTIATION: "bg-violet-50 text-violet-700", APPROVED: "bg-blue-50 text-blue-700", ACTIVE: "bg-green-50 text-green-700", ENDED: "bg-slate-100 text-slate-500",
  TERMINATED: "bg-slate-100 text-slate-500",
};

export const DEFAULT_CONTRACT_TYPES = [
  "NDA", "Terms and conditions", "Master supply agreement", "Division supply agreement", "Service level agreement (SLA)",
  "Employment contract", "End-user license agreement (EULA)", "Rental agreement", "Lease agreement", "Other",
];

export const SUGGESTED_CATEGORIES = [
  "Facilities", "Insurance", "IT", "Legal", "Recruitment", "Maintenance", "Cars", "Management consulting", "Hardware",
  "Software", "Raw material", "Label", "Capital equipment", "Hotel", "Flight",
];

export const canViewContracts = (u: CurrentUser) => hasPermission(u, "contract.read") || hasPermission(u, "contract.manage");
export const canManageContracts = (u: CurrentUser, companyId?: string) => hasPermission(u, "contract.manage", companyId);

// The tenant's contract types; the default list is added the first time.
export async function getContractTypes(tenantId: string, all = false) {
  if (!(await db.contractType.count({ where: { tenantId } }))) {
    await db.contractType.createMany({ data: DEFAULT_CONTRACT_TYPES.map((name, i) => ({ tenantId, name, sortOrder: i })), skipDuplicates: true });
  }
  return db.contractType.findMany({ where: { tenantId, ...(all ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

export async function nextContractNumber(tx: Prisma.TransactionClient, companyId: string) {
  const c = await tx.company.update({ where: { id: companyId }, data: { nextContractNumber: { increment: 1 } } });
  return `C-${String(c.nextContractNumber - 1).padStart(6, "0")}`;
}

const optText = (max = 200) => z.string().trim().max(max).transform((v) => v || null);
const optDate = z.string().trim().transform((v, ctx) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) { ctx.addIssue({ code: "custom", message: `Invalid date: ${v}` }); return z.NEVER; }
  return d;
});
const money = (label: string) => z.string().trim().transform((v, ctx) => {
  const n = v ? Number(v.replace(/,/g, "")) : 0;
  if (!Number.isFinite(n) || n < 0) { ctx.addIssue({ code: "custom", message: `${label} must be a positive number` }); return z.NEVER; }
  return n;
});

export const contractSchema = z.object({
  companyId: z.string().min(1, "Choose a company"),
  name: z.string().trim().min(1, "Contract name is required").max(200),
  typeId: optText(50),
  supplierId: z.string().min(1, "Choose a supplier"),
  categoryId: optText(50),
  ownerId: z.string().min(1, "Choose the contract owner"),
  businessOwnerId: optText(50),
  departmentId: optText(50),
  parentId: optText(50),
  internalRef: optText(60),
  description: optText(5000),
  currencyCode: z.string().length(3, "Choose a currency"),
  totalValue: money("Total value"),
  annualValue: money("Annual value"),
  startDate: optDate,
  endDate: optDate,
  evergreen: z.boolean(),
  autoRenew: z.boolean(),
  noticeDays: z.string().trim().transform((v, ctx) => {
    if (!v) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 3650) { ctx.addIssue({ code: "custom", message: "Notice period: whole days, 0–3650" }); return z.NEVER; }
    return n;
  }),
}).superRefine((c, ctx) => {
  if (c.startDate && c.endDate && c.endDate <= c.startDate) ctx.addIssue({ code: "custom", message: "End date must be after the start date", path: ["endDate"] });
  if (c.evergreen && c.endDate) ctx.addIssue({ code: "custom", message: "An evergreen contract has no end date: clear the end date or untick evergreen", path: ["endDate"] });
});

// Last day to give notice (cancel) before the end date.
export function noticeDeadline(c: { endDate: Date | null; noticeDays: number | null }) {
  if (!c.endDate) return null;
  return new Date(c.endDate.getTime() - (c.noticeDays ?? 0) * 86_400_000);
}

// Contract value falling in a calendar year: annual value × share of the year the contract runs.
// No annual value → total value spread evenly over the contract term.
export function valueInYear(c: { annualValue: unknown; totalValue: unknown; startDate: Date | null; endDate: Date | null; evergreen: boolean }, year: number) {
  const ys = Date.UTC(year, 0, 1), ye = Date.UTC(year + 1, 0, 1);
  const start = c.startDate?.getTime() ?? ys;
  const end = c.endDate ? c.endDate.getTime() + 86_400_000 : c.evergreen || !c.startDate ? ye : start + 365 * 86_400_000;
  const overlap = Math.max(0, Math.min(end, ye) - Math.max(start, ys));
  if (!overlap) return 0;
  const annual = Number(c.annualValue);
  if (annual > 0) return (annual * overlap) / (ye - ys);
  const total = Number(c.totalValue);
  return end > start ? (total * overlap) / (end - start) : 0;
}

// Fills {Placeholders} in template text from a contract.
export function fillTemplate(body: string, vals: Record<string, string>) {
  return body.replace(/\{([^{}]+)\}/g, (m, key: string) => vals[key.trim().toLowerCase()] ?? m);
}
export const PLACEHOLDERS = ["Supplier", "Supplier address", "Company", "Contract name", "Contract number", "Start date", "End date", "Value", "Annual value", "Currency", "Notice days", "Owner", "Today"];

// Whole days from now until a date (negative = past).
export const daysUntil = (d: Date) => Math.ceil((d.getTime() - Date.now()) / 86_400_000);
export const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000);
