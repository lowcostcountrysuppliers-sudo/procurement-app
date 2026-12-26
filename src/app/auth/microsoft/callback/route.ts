import { cookies } from "next/headers";
import { audit } from "@/lib/audit";
import { createSession, getCurrentUser, hasPermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/email";
import { finishFlow, FLOW_COOKIE, microsoftReady, type Flow, type MsPerson } from "@/lib/microsoft";
import { moduleOn } from "@/lib/modules";
import { accessBlock } from "@/lib/subscription";

const go = (path: string, p?: Record<string, string>) => new Response(null, { status: 303, headers: { Location: `${APP_URL}${path}${p ? `?${new URLSearchParams(p)}` : ""}`, "Cache-Control": "no-store" } });
const HOME = { login: "/login", connect: "/settings/microsoft", link: "/account" } as const;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, store = await cookies();
  let flow: Flow | null = null;
  try { flow = JSON.parse(store.get(FLOW_COOKIE)?.value ?? "null"); } catch { /* no usable cookie */ }
  store.delete({ name: FLOW_COOKIE, path: "/auth/microsoft" });
  if (!microsoftReady() || !flow || !HOME[flow.mode] || q.get("state") !== flow.state) return go("/login", { ms: "failed" });
  const home = HOME[flow.mode], code = q.get("code");
  if (!code) return go(home, { ms: q.get("error") === "access_denied" ? "cancelled" : "failed" });
  const person = await finishFlow(code, flow);
  if (!person) return go(home, { ms: "failed" });
  if (flow.mode === "login") return login(person, req);

  const user = await getCurrentUser();
  if (!user) return go("/login", { ms: "failed" });
  if (!moduleOn(user.tenant, "microsoft")) return go("/dashboard");
  if (flow.mode === "connect") {
    if (!hasPermission(user, "admin.settings")) return go("/dashboard");
    const other = user.tenant.msTenantId !== person.tid, domain = person.emails[0]?.split("@")[1] ?? null;
    await db.$transaction([
      // Another directory: the old links between people and accounts no longer count.
      ...(other ? [db.user.updateMany({ where: { tenantId: user.tenantId }, data: { msObjectId: null } })] : []),
      db.user.updateMany({ where: { tenantId: user.tenantId, msObjectId: person.oid }, data: { msObjectId: null } }),
      db.user.update({ where: { id: user.id }, data: { msObjectId: person.oid } }),
      db.tenant.update({ where: { id: user.tenantId }, data: { msTenantId: person.tid, msDomain: domain, ...(other ? { msSignIn: true, msPasswordsOff: false } : {}) } }),
    ]);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "microsoft.connected", details: { domain } });
    return go(home, { ms: "connected" });
  }
  if (user.tenant.msTenantId !== person.tid) return go(home, { ms: "other" });
  if (await db.user.count({ where: { tenantId: user.tenantId, msObjectId: person.oid, id: { not: user.id } } })) return go(home, { ms: "taken" });
  await db.user.update({ where: { id: user.id }, data: { msObjectId: person.oid } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "microsoft.linked", entityType: "User", entityId: user.id });
  return go(home, { ms: "linked" });
}

async function login(p: MsPerson, req: Request) {
  const ipAddress = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  // Known people are found by their id in the connected directory. The email is only used the first time, and only inside
  // the directory of the same customer: an email from another directory proves nothing.
  const where = { tenant: { msTenantId: p.tid, msSignIn: true, NOT: { modulesOff: { has: "microsoft" } } } };
  let user = await db.user.findFirst({ where: { ...where, msObjectId: p.oid }, include: { tenant: true } });
  for (const email of p.emails) user ??= await db.user.findFirst({ where: { ...where, email, msObjectId: null }, include: { tenant: true } });
  if (!user) return go("/login", { ms: "unknown", ...(p.emails[0] ? { who: p.emails[0] } : {}) });
  if (!user.isActive) {
    await audit({ tenantId: user.tenantId, userId: user.id, action: "user.login_failed", ipAddress });
    return go("/login", { ms: "unknown", who: user.email });
  }
  const blocked = await accessBlock(user.tenant);
  if (blocked) return go("/login", { ms: blocked });
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), msObjectId: p.oid } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "user.login", ipAddress, details: { with: "microsoft" } });
  await createSession(user.id);
  return go("/dashboard");
}
