import "server-only";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/email";
import type { TeamsEvent } from "@/lib/teams-events";

// Only addresses that Workflows in Teams really hands out, so the server never calls any other machine.
const HOSTS = [".logic.azure.com", ".api.powerplatform.com"];
export function teamsUrl(typed: string) {
  try {
    const u = new URL(typed.trim());
    if (process.env.TEAMS_TEST_URL && u.href.startsWith(process.env.TEAMS_TEST_URL)) return u.href;
    return u.protocol === "https:" && !u.port && !u.username && !u.password && HOSTS.some((h) => u.hostname.endsWith(h)) ? u.href : null;
  } catch { return null; }
}

// Teams reads [text](address) as a link; names typed by people must stay plain text.
const plain = (s: string) => s.replace(/\[/g, "(").replace(/\]/g, ")").slice(0, 300);

// facts: name and value. amounts: only shown when the channel allows it.
export type TeamsMessage = { title: string; facts: [string, string][]; amounts?: [string, string][]; path: string };

export async function postToTeams(url: string, m: TeamsMessage, showAmounts: boolean) {
  const safe = teamsUrl(url);
  if (!safe) return false;
  const facts = [...m.facts, ...(showAmounts ? m.amounts ?? [] : [])].map(([title, value]) => ({ title: plain(title), value: plain(value) }));
  const card = {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4",
    body: [{ type: "TextBlock", text: plain(m.title), weight: "Bolder", size: "Medium", wrap: true }, ...(facts.length ? [{ type: "FactSet", facts }] : [])],
    actions: [{ type: "Action.OpenUrl", title: "Open in Procurement", url: `${APP_URL}${m.path}` }],
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(safe, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content: card }] }),
      });
      if (res.ok) return true;
      if (res.status !== 429 && res.status < 500) { console.error("Teams message refused:", res.status); return false; }
    } catch (e) {
      // The address is a secret, so only the kind of problem is logged.
      console.error("Teams message failed:", e instanceof Error ? e.name : "unknown");
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
  }
  return false;
}

// Sends a notice to every channel of the company that asked for it. Never throws: a Teams problem must not stop anything.
export async function tellTeams(companyId: string, event: TeamsEvent, m: TeamsMessage) {
  try {
    const channels = await db.teamsChannel.findMany({ where: { companyId, events: { has: event }, tenant: { NOT: { modulesOff: { has: "microsoft" } } } } });
    await Promise.all(channels.map(async (c) => {
      const ok = await postToTeams(c.url, m, c.showAmounts);
      if (ok === !!c.failedAt) await db.teamsChannel.updateMany({ where: { id: c.id }, data: { failedAt: ok ? null : new Date() } });
    }));
  } catch (e) {
    console.error("Teams message failed:", e instanceof Error ? e.name : "unknown");
  }
}
