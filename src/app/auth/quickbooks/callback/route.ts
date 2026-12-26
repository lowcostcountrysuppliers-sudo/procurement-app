import { cookies } from "next/headers";
import { audit } from "@/lib/audit";
import { mayConnect } from "@/lib/books-access";
import { APP_URL } from "@/lib/email";
import { connectQuickbooks, QB_COOKIE } from "@/lib/quickbooks";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, store = await cookies();
  let flow: { state: string; companyId: string } | null = null;
  try { flow = JSON.parse(store.get(QB_COOKIE)?.value ?? "null"); } catch { /* no usable cookie */ }
  store.delete({ name: QB_COOKIE, path: "/auth/quickbooks" });
  const go = (qb: string) => new Response(null, { status: 303, headers: { Location: `${APP_URL}/settings/quickbooks?${new URLSearchParams({ qb, ...(flow ? { company: flow.companyId } : {}) })}`, "Cache-Control": "no-store" } });
  if (!flow?.state || q.get("state") !== flow.state) return go("failed");
  const who = await mayConnect(flow.companyId, "quickbooks");
  if (!who) return go("failed");
  const code = q.get("code"), realmId = q.get("realmId") ?? "";
  if (!code || !/^\d{1,30}$/.test(realmId)) return go(q.get("error") === "access_denied" ? "cancelled" : "failed");
  const result = await connectQuickbooks({ id: flow.companyId, tenantId: who.tenantId }, code, realmId);
  if (result === "connected") await audit({ tenantId: who.tenantId, userId: who.id, action: "quickbooks.connected", entityType: "Company", entityId: flow.companyId });
  return go(result);
}
