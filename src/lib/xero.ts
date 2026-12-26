import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { APP_URL, sendMail } from "@/lib/email";
import type { XeroLink } from "@/generated/prisma/client";

// Talks to Xero: connecting a company, keeping the connection alive, and every call. What is sent is decided in xero-sync.ts.
// One free app registration serves all customers. The app may add bills, suppliers and files. It has no right to pay.
const TEST = process.env.XERO_TEST_URL;
const AUTHORIZE = TEST ? `${TEST}/authorize` : "https://login.xero.com/identity/connect/authorize";
const IDENTITY = TEST ? `${TEST}/connect` : "https://identity.xero.com/connect";
const CONNECTIONS = TEST ? `${TEST}/connections` : "https://api.xero.com/connections";
const API = TEST ? `${TEST}/api` : "https://api.xero.com/api.xro/2.0";
const SCOPES = "offline_access accounting.invoices accounting.contacts accounting.attachments accounting.settings.read";
export const XERO_REDIRECT = `${APP_URL}/auth/xero/callback`;
export const XERO_COOKIE = "xero_flow";

export const xeroReady = () => !!(process.env.XERO_CLIENT_ID && process.env.XERO_CLIENT_SECRET);
export const xeroPlaces = () => Number(process.env.XERO_PLACES) || 5;
export const xeroPlacesUsed = () => db.xeroLink.count({ where: { connectionId: { not: null } } });
export const connected = (l: XeroLink | null): l is XeroLink => !!l?.refreshToken;

export const authorizeUrl = (state: string) => `${AUTHORIZE}?${new URLSearchParams({ response_type: "code", client_id: process.env.XERO_CLIENT_ID!, redirect_uri: XERO_REDIRECT, scope: SCOPES, state })}`;

// temporary: try again later. refused: Xero says why, somebody has to change something. broken: connect again.
export class XeroError extends Error {
  constructor(public kind: "temporary" | "refused" | "broken", message: string, public status = 0) { super(message); }
}

// ---------- Tokens, encrypted in the database ----------

const key = () => Buffer.from(hkdfSync("sha256", process.env.XERO_CLIENT_SECRET!, "", "xero-tokens", 32));
function seal(text: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv), body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function open(sealed: string) {
  try {
    const b = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch { throw new XeroError("broken", "The saved connection cannot be read."); }
}

type Tokens = { access_token: string; refresh_token: string; expires_in: number };
async function send(url: string, init: RequestInit) {
  try { return await fetch(url, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(25_000) }); }
  catch (e) { throw new XeroError("temporary", `Xero did not answer (${e instanceof Error ? e.name : "unknown"}).`); }
}
async function tokenCall(body: Record<string, string>): Promise<Tokens> {
  const res = await send(`${IDENTITY}/token`, { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${process.env.XERO_CLIENT_ID}:${process.env.XERO_CLIENT_SECRET}`).toString("base64")}` }, body: new URLSearchParams(body) });
  const b = (await res.json().catch(() => ({}))) as Partial<Tokens> & { error?: string };
  if (res.ok && b.access_token && b.refresh_token) return b as Tokens;
  // Only "invalid_grant" means that the connection has ended. A wrong secret on our side must not disconnect every customer.
  throw new XeroError(b.error === "invalid_grant" ? "broken" : "temporary", `Xero refused the connection (${b.error ?? res.status}).`);
}
const stored = (t: Tokens) => ({ accessToken: seal(t.access_token), refreshToken: seal(t.refresh_token), accessUntil: new Date(Date.now() + (t.expires_in - 120) * 1000) });

// A refresh token works once, so the row is locked while a new one is fetched.
async function accessToken(companyId: string, old?: string): Promise<{ token: string; orgId: string }> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM "XeroLink" WHERE "companyId" = ${companyId} FOR UPDATE`;
    const l = await tx.xeroLink.findUnique({ where: { companyId } });
    if (!connected(l) || !l.accessToken) throw new XeroError("broken", "Xero is not connected.");
    const token = open(l.accessToken);
    if (token !== old && l.accessUntil && l.accessUntil > new Date()) return { token, orgId: l.orgId };
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: open(l.refreshToken!) });
    await tx.xeroLink.update({ where: { companyId }, data: stored(t) });
    return { token: t.access_token, orgId: l.orgId };
  }, { timeout: 40_000, maxWait: 40_000 });
}

// The connection ended in Xero: remember it and tell the company admins once.
async function markBroken(companyId: string) {
  const { count } = await db.xeroLink.updateMany({ where: { companyId, brokenAt: null, refreshToken: { not: null } }, data: { brokenAt: new Date() } });
  if (!count) return;
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { memberships: { where: { role: { key: "admin" }, user: { isActive: true } }, select: { user: { select: { email: true } } } } } });
  await sendMail({ to: c.memberships.map((m) => m.user.email), subject: "Please connect Xero again", lines: ["Hello,", `Xero no longer accepts the connection of ${c.name}. Until you connect it again, no invoices are sent to Xero and paid ones do not come back.`, "Nothing is lost: waiting invoices are sent as soon as you are connected."], button: { label: "Connect Xero", url: `${APP_URL}/settings/xero` } });
}

// ---------- Calls ----------

type Call = { method?: "GET" | "PUT" | "POST"; body?: unknown; file?: { data: Uint8Array; mime: string }; idempotencyKey?: string; since?: Date | null };
type Problem = { Message?: string; Detail?: string; Elements?: { ValidationErrors?: { Message?: string }[] }[] };

export async function xero<T>(companyId: string, path: string, o: Call = {}): Promise<T> {
  try {
    let used: string | undefined;
    for (let attempt = 1; ; attempt++) {
      const { token, orgId } = await accessToken(companyId, used);
      const res = await send(`${API}/${path}`, {
        method: o.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`, "Xero-Tenant-Id": orgId, Accept: "application/json",
          ...(o.file ? { "Content-Type": o.file.mime } : o.body ? { "Content-Type": "application/json" } : {}),
          ...(o.idempotencyKey ? { "Idempotency-Key": o.idempotencyKey } : {}), ...(o.since ? { "If-Modified-Since": o.since.toUTCString() } : {}),
        },
        body: o.file ? new Uint8Array(o.file.data) : o.body ? JSON.stringify(o.body) : undefined,
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 401 && attempt === 1) { used = token; continue; }
      if (res.status === 401 || res.status === 403) throw new XeroError("broken", "Xero no longer accepts the connection.", res.status);
      if (res.status === 429 || res.status >= 500) throw new XeroError("temporary", `Xero is busy (${res.status}).`, res.status);
      const b = (await res.json().catch(() => ({}))) as Problem;
      const why = [...new Set((b.Elements ?? []).flatMap((e) => e.ValidationErrors ?? []).map((v) => v.Message).filter(Boolean))].join(" ");
      throw new XeroError("refused", (why || b.Detail || b.Message || `Error ${res.status}`).slice(0, 400), res.status);
    }
  } catch (e) {
    if (e instanceof XeroError && e.kind === "broken") await markBroken(companyId);
    throw e;
  }
}

// Text inside a filter, such as Name=="...".
export const quoted = (s: string) => `"${s.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
// Xero writes dates as /Date(1734652800000+0000)/
export function xeroDate(v: unknown) {
  const m = /\/Date\((-?\d+)/.exec(String(v ?? ""));
  if (!m) return null;
  const d = new Date(Number(m[1]));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

// ---------- Connecting ----------

export type XeroAccount = { code: string; name: string; kind: string };
export type XeroTax = { type: string; name: string; rate: number };
export type XeroLists = { accounts?: XeroAccount[]; taxes?: XeroTax[] };
export const listsOf = (l: { lists: unknown }) => l.lists as XeroLists;

export async function readLists(companyId: string) {
  const { Accounts } = await xero<{ Accounts: { Code?: string; Name: string; Type: string; Status: string; Class: string; SystemAccount?: string }[] }>(companyId, "Accounts");
  const { TaxRates } = await xero<{ TaxRates: { Name: string; TaxType: string; Status: string; EffectiveRate: number; CanApplyToExpenses?: boolean }[] }>(companyId, "TaxRates");
  const lists: XeroLists = {
    accounts: Accounts.filter((a) => a.Status === "ACTIVE" && a.Code && a.Type !== "BANK" && !a.SystemAccount && ["EXPENSE", "ASSET", "LIABILITY"].includes(a.Class)).map((a) => ({ code: a.Code!, name: a.Name, kind: a.Class })).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })),
    taxes: TaxRates.filter((t) => t.Status === "ACTIVE" && t.CanApplyToExpenses !== false && !t.TaxType.includes("OUTPUT")).map((t) => ({ type: t.TaxType, name: t.Name, rate: Number(t.EffectiveRate) })),
  };
  await db.xeroLink.update({ where: { companyId }, data: { lists, listsAt: new Date() } });
  return lists;
}

// Ends the connection in Xero, which frees the place. The choices of the company stay saved.
export async function disconnectXero(companyId: string) {
  const l = await db.xeroLink.findUnique({ where: { companyId } });
  if (!l) return;
  if (l.connectionId) {
    try {
      const { token } = await accessToken(companyId);
      await dropConnection(token, l.connectionId);
    } catch (e) { if (!(e instanceof XeroError)) throw e; console.error("Xero disconnect:", e.message); }
  }
  await db.xeroLink.update({ where: { companyId }, data: { accessToken: null, refreshToken: null, accessUntil: null, connectionId: null, brokenAt: null } });
}
const dropConnection = (token: string, id: string) => send(`${CONNECTIONS}/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });

// Finishes connecting. "taken": this organisation already belongs to another company here. "full": no place left.
export async function connectXero(company: { id: string; tenantId: string }, code: string): Promise<"connected" | "failed" | "taken" | "full"> {
  let t: Tokens, found: { id: string; authEventId?: string; tenantId: string; tenantType: string; tenantName: string }[];
  try {
    t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: XERO_REDIRECT });
    const res = await send(CONNECTIONS, { headers: { Authorization: `Bearer ${t.access_token}`, Accept: "application/json" } });
    if (!res.ok) return "failed";
    found = await res.json();
  } catch (e) { console.error("Xero connection failed:", e instanceof Error ? e.message : e); return "failed"; }
  // Somebody can have several organisations: take the one that was chosen just now.
  let event: unknown;
  try { event = JSON.parse(Buffer.from(t.access_token.split(".")[1], "base64url").toString()).authentication_event_id; } catch { /* not readable: fall back below */ }
  const orgs = found.filter((c) => c.tenantType === "ORGANISATION"), org = orgs.find((c) => event && c.authEventId === event) ?? (orgs.length === 1 ? orgs[0] : undefined);
  if (!org) return "failed";
  if (await db.xeroLink.count({ where: { orgId: org.tenantId, companyId: { not: company.id }, connectionId: { not: null } } })) return "taken";
  const old = await db.xeroLink.findUnique({ where: { companyId: company.id } }), same = old?.orgId === org.tenantId;
  if (!old?.connectionId && (await xeroPlacesUsed()) >= xeroPlaces()) { await dropConnection(t.access_token, org.id).catch(() => {}); return "full"; }
  if (old?.connectionId && !same) await disconnectXero(company.id);
  const data = { tenantId: company.tenantId, orgId: org.tenantId, orgName: org.tenantName, connectionId: org.id, brokenAt: null, lookedAt: null, ...stored(t) };
  await db.$transaction([
    db.xeroLink.upsert({
      where: { companyId: company.id }, create: { companyId: company.id, ...data },
      // Connected again after a break: invoices of the time between are still sent.
      update: { ...data, ...(same && connected(old) ? {} : { connectedAt: new Date() }), ...(same ? {} : { accounts: {}, taxes: {}, defaultAccount: null, lists: {}, shortCode: null }) },
    }),
    ...(same ? [] : [
      db.xeroContact.deleteMany({ where: { companyId: company.id } }),
      db.invoice.updateMany({ where: { companyId: company.id, OR: [{ xeroOrg: null }, { xeroOrg: { not: org.tenantId } }] }, data: { xeroId: null, xeroOrg: null, xeroFor: null, xeroFound: false, xeroAsked: false, xeroError: null } }),
    ]),
  ]);
  try {
    const { Organisations } = await xero<{ Organisations: { Name: string; ShortCode?: string }[] }>(company.id, "Organisation");
    await db.xeroLink.update({ where: { companyId: company.id }, data: { orgName: Organisations[0].Name, shortCode: Organisations[0].ShortCode ?? null } });
    await readLists(company.id);
  } catch (e) { console.error("Xero lists:", e instanceof Error ? e.message : e); /* the hourly run reads them again */ }
  return "connected";
}
