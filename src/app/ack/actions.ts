"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { emailAcknowledged } from "@/lib/po-mail";

// Public: the supplier acknowledges a PO through the secret link. No account needed.
export async function acknowledgePo(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const name = String(formData.get("name") ?? "").trim().slice(0, 100);
  const note = String(formData.get("note") ?? "").trim().slice(0, 1000);
  if (!name) redirect(`/ack/${token}?error=1`);
  const po = await db.purchaseOrder.findUnique({ where: { ackToken: token } });
  if (!po) redirect(`/ack/${token}`);
  if (po.status === "SENT") {
    await db.purchaseOrder.update({ where: { id: po.id }, data: { status: "ACKNOWLEDGED", ackAt: new Date(), ackByName: `${name} (supplier)`, ackNote: note || null } });
    await audit({ tenantId: po.tenantId, action: "po.acknowledged", entityType: "PurchaseOrder", entityId: po.id, details: { number: po.number, version: po.version, by: name } });
    after(() => emailAcknowledged(po.id, name, note || null));
  }
  redirect(`/ack/${token}`);
}
