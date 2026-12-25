import type { ModuleKey } from "@/lib/modules";

// The notices a company can send to a Teams channel.
export const TEAMS_EVENTS = [
  { key: "approval", text: "A purchase order or contract waits for approval", on: true, module: ["purchase_orders", "contracts"] },
  { key: "decided", text: "A purchase order or contract is approved or rejected", on: true, module: ["purchase_orders", "contracts"] },
  { key: "delivery_late", text: "A delivery is late", on: true, module: ["purchase_orders"] },
  { key: "contract_ending", text: "A contract ends or renews soon", on: true, module: ["contracts"] },
  { key: "invoice_difference", text: "An invoice does not match the order", on: false, module: ["invoices"] },
  { key: "ticket_late", text: "A ticket is late", on: false, module: ["tickets"] },
] as const satisfies { key: string; text: string; on: boolean; module: ModuleKey[] }[];
export type TeamsEvent = (typeof TEAMS_EVENTS)[number]["key"];
