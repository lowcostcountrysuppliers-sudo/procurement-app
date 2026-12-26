import type { ApprovalDocType } from "@/generated/prisma/client";

// Modules the platform owner can switch on or off per customer. Data is kept when a module is off.
// Supplier Master, Settings and Approvals are always on, because every module needs them.
export const MODULES = [
  { key: "purchase_orders", name: "Purchase orders", text: "Create, approve and send POs, delivery reminders" },
  { key: "catalog", name: "Catalog", text: "Supplier price lists, shop for all employees, requests to the manager, price history. Needs Purchase orders" },
  { key: "invoices", name: "Goods receipt and invoices", text: "Receive deliveries, compare invoices with the order and the goods, payment list. Needs Purchase orders" },
  { key: "contracts", name: "Contracts", text: "Contracts, clause library, signature, renewals" },
  { key: "evaluations", name: "Vendor evaluation", text: "Supplier scores, audit dates, questionnaires, improvement actions" },
  { key: "spend", name: "Spend analysis", text: "Spend by category and supplier, uploads from other systems, detailed analysis" },
  { key: "expenses", name: "Expense management", text: "Receipts, own car, trips, approval, payment dates, export for the accounts" },
  { key: "tickets", name: "Tickets", text: "Employees ask any department for help, daily follow-up by email, weekly and monthly report" },
] as const;
// Links to other programs, switched per customer in the same way.
export const INTEGRATIONS = [
  { key: "microsoft", name: "Microsoft 365", text: "Sign in with the work account, notices in Teams" },
  { key: "xero", name: "Xero", text: "Checked invoices and approved expenses go to Xero, paid ones come back. Needs Goods receipt and invoices, or Expense management" },
  { key: "quickbooks", name: "QuickBooks", text: "For companies in the USA: checked invoices and approved expenses go to QuickBooks, paid ones come back. Needs Goods receipt and invoices, or Expense management" },
] as const;
// Off for a new customer until the owner switches them on: Xero has few free places, and Intuit must first allow QuickBooks for real customers.
export const STARTS_OFF: string[] = ["xero", "quickbooks"];
export const SWITCHES = [...MODULES, ...INTEGRATIONS];
export type ModuleKey = (typeof SWITCHES)[number]["key"];

export const moduleOn = (t: { modulesOff: string[] }, key: ModuleKey) => !t.modulesOff.includes(key);

export const PERMISSION_MODULE: Record<string, ModuleKey | undefined> = {
  "po.manage": "purchase_orders",
  "goods.receive": "invoices",
  "contract.read": "contracts",
  "contract.manage": "contracts",
  "ticket.create": "tickets",
};

const DOC_MODULE: Partial<Record<ApprovalDocType, ModuleKey>> = { PURCHASE_ORDER: "purchase_orders", CONTRACT: "contracts", EXPENSE: "expenses", EXPENSE_TRIP: "expenses", PURCHASE_REQUEST: "catalog", INVOICE: "invoices" };
const DOC_TYPES: ApprovalDocType[] = ["PURCHASE_ORDER", "CONTRACT", "EXPENSE", "EXPENSE_TRIP", "PURCHASE_REQUEST", "INVOICE"];
// The kinds of document that can be approved with the modules this customer has.
export const docTypesOn = (t: { modulesOff: string[] }) => DOC_TYPES.filter((d) => !DOC_MODULE[d] || moduleOn(t, DOC_MODULE[d]));
