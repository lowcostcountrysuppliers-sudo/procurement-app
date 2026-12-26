import { cookies } from "next/headers";
import { audit } from "@/lib/audit";
import { mayConnect } from "@/lib/books-access";
import { APP_URL, sendMail } from "@/lib/email";
import { platformNotifyEmails } from "@/lib/subscription";
import { connectXero, XERO_COOKIE, xeroPlaces, xeroPlacesUsed } from "@/lib/xero";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, store = await cookies();
  let flow: { state: string; companyId: string } | null = null;
  try { flow = JSON.parse(store.get(XERO_COOKIE)?.value ?? "null"); } catch { /* no usable cookie */ }
  store.delete({ name: XERO_COOKIE, path: "/auth/xero" });
  const go = (xero: string) => new Response(null, { status: 303, headers: { Location: `${APP_URL}/settings/xero?${new URLSearchParams({ xero, ...(flow ? { company: flow.companyId } : {}) })}`, "Cache-Control": "no-store" } });
  if (!flow?.state || q.get("state") !== flow.state) return go("failed");
  const who = await mayConnect(flow.companyId, "xero");
  if (!who) return go("failed");
  const code = q.get("code");
  if (!code) return go(q.get("error") === "access_denied" ? "cancelled" : "failed");
  const before = await xeroPlacesUsed(), result = await connectXero({ id: flow.companyId, tenantId: who.tenantId }, code);
  if (result === "connected") {
    await audit({ tenantId: who.tenantId, userId: who.id, action: "xero.connected", entityType: "Company", entityId: flow.companyId });
    const used = await xeroPlacesUsed(), all = xeroPlaces();
    if (used > before && used >= all - 1) await sendMail({
      to: platformNotifyEmails(), subject: `Xero: ${used} of ${all} places are used`,
      lines: ["Hello,", `${who.tenant.name} has just connected Xero. Now ${used} of your ${all} places are used.`, used >= all ? "The next customer cannot connect until a place is free or you choose a larger plan at developer.xero.com." : "One more customer can connect. After that you need a larger plan at developer.xero.com."],
      button: { label: "Open the platform panel", url: `${APP_URL}/platform` },
    });
  }
  return go(result);
}
