"use server";

import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { hasPermission, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { moduleOn } from "@/lib/modules";
import { postToTeams, teamsUrl } from "@/lib/teams";
import { TEAMS_EVENTS } from "@/lib/teams-events";

const PATH = "/settings/microsoft";
const back = (p: Record<string, string>): never => redirect(`${PATH}?${new URLSearchParams(p)}`);
async function requireAdmin() {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "microsoft")) redirect("/dashboard");
  return user;
}

export async function saveSignIn(fd: FormData) {
  const user = await requireAdmin();
  if (!user.tenant.msTenantId) return back({ error: "Connect Microsoft 365 first." });
  const msSignIn = fd.get("msSignIn") === "on", msPasswordsOff = msSignIn && fd.get("msPasswordsOff") === "on";
  await db.tenant.update({ where: { id: user.tenantId }, data: { msSignIn, msPasswordsOff } });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "microsoft.settings", details: { msSignIn, msPasswordsOff } });
  back({ saved: "the sign-in" });
}

export async function disconnect() {
  const user = await requireAdmin();
  await db.$transaction([
    db.user.updateMany({ where: { tenantId: user.tenantId }, data: { msObjectId: null } }),
    db.tenant.update({ where: { id: user.tenantId }, data: { msTenantId: null, msDomain: null, msSignIn: true, msPasswordsOff: false } }),
  ]);
  await audit({ tenantId: user.tenantId, userId: user.id, action: "microsoft.disconnected" });
  back({ ms: "disconnected" });
}

// Saves, tests or removes one channel. The saved address is never shown again; an empty field keeps it.
export async function saveChannel(fd: FormData) {
  const user = await requireAdmin(), id = String(fd.get("id") ?? ""), op = String(fd.get("op") ?? "save");
  const mine = new Set(user.memberships.map((m) => m.companyId));
  const old = id ? await db.teamsChannel.findFirst({ where: { id, companyId: { in: [...mine] } } }) : null;
  if (id && !old) return back({ error: "Channel not found." });
  const log = (action: string, name: string) => audit({ tenantId: user.tenantId, userId: user.id, action, entityType: "TeamsChannel", details: { name } });
  if (op === "remove" && old) {
    await db.teamsChannel.delete({ where: { id: old.id } });
    await log("teams.channel_removed", old.name);
    return back({ saved: `the changes. ${old.name} was removed` });
  }
  if (op === "test" && old) {
    const ok = await postToTeams(old.url, { title: "Test message", facts: [["From", user.name], ["Channel", old.name]], path: PATH }, false);
    await db.teamsChannel.update({ where: { id: old.id }, data: { failedAt: ok ? null : new Date() } });
    return back(ok ? { tested: old.name } : { error: `Teams did not accept the message for "${old.name}". Copy the link again from Workflows in Teams and save it here.` });
  }
  const again = (error: string) => back({ ...(old ? { edit: old.id } : { add: "1" }), error });
  const name = String(fd.get("name") ?? "").trim().slice(0, 60), typed = String(fd.get("url") ?? "").trim(), url = typed ? teamsUrl(typed) : old?.url;
  const companyId = old?.companyId ?? String(fd.get("companyId") ?? ""), picked = fd.getAll("events").map(String);
  if (!mine.has(companyId)) return again("Company not found.");
  if (name.length < 2) return again("Give the channel a name.");
  if (!url) return again(typed ? "This is not a link from Workflows in Teams. It starts with https:// and contains logic.azure.com or api.powerplatform.com." : "Paste the link from Teams.");
  if (!old && (await db.teamsChannel.count({ where: { companyId } })) >= 20) return again("Up to 20 channels are possible.");
  const data = { name, url, events: TEAMS_EVENTS.map((e) => e.key).filter((k) => picked.includes(k)), showAmounts: fd.get("showAmounts") === "on" };
  if (!data.events.length) return again("Choose at least one message.");
  if (old) await db.teamsChannel.update({ where: { id: old.id }, data: { ...data, ...(typed ? { failedAt: null } : {}) } });
  else await db.teamsChannel.create({ data: { ...data, companyId, tenantId: user.tenantId } });
  await log(old ? "teams.channel_changed" : "teams.channel_added", name);
  back({ saved: name });
}
