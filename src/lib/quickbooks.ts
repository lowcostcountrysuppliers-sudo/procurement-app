import "server-only";
import { BooksError, forgetExpenseAccounts, forgetSent, QB, send as sendTo, tokenBox } from "@/lib/books";
import { db } from "@/lib/db";
import { APP_URL, sendMail } from "@/lib/email";
import type { QuickbooksLink } from "@/generated/prisma/client";

// Talks to QuickBooks Online: connecting a company, keeping the connection alive, and every call. What is sent is decided in quickbooks-sync.ts.
// One free app registration serves all customers. The app adds bills, vendor credits, suppliers and files. It never adds a payment.
// QUICKBOOKS_SANDBOX=true uses the free test companies of Intuit, which have their own keys.
const TEST = process.env.QUICKBOOKS_TEST_URL, SANDBOX = process.env.QUICKBOOKS_SANDBOX === "true";
const AUTHORIZE = TEST ? `${TEST}/authorize` : "https://appcenter.intuit.com/connect/oauth2";
const TOKEN = TEST ? `${TEST}/token` : "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const REVOKE = TEST ? `${TEST}/revoke` : "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
const API = TEST ? `${TEST}/v3/company` : `https://${SANDBOX ? "sandbox-" : ""}quickbooks.api.intuit.com/v3/company`;
export const QB_PAGES = `https://app.${SANDBOX ? "sandbox." : ""}qbo.intuit.com/app`;
export const QB_REDIRECT = `${APP_URL}/auth/quickbooks/callback`;
export const QB_COOKIE = "quickbooks_flow";

export const quickbooksReady = () => !!(process.env.QUICKBOOKS_CLIENT_ID && process.env.QUICKBOOKS_CLIENT_SECRET);
export const quickbooksTestMode = () => SANDBOX;
export const qbConnected = (l: QuickbooksLink | null): l is QuickbooksLink => !!l?.refreshToken;
export const authorizeUrl = (state: string) => `${AUTHORIZE}?${new URLSearchParams({ response_type: "code", client_id: process.env.QUICKBOOKS_CLIENT_ID!, redirect_uri: QB_REDIRECT, scope: "com.intuit.quickbooks.accounting", state })}`;

const { seal, open } = tokenBox(() => process.env.QUICKBOOKS_CLIENT_SECRET!, "quickbooks-tokens"), send = (url: string, init: RequestInit) => sendTo("QuickBooks", url, init);
const basic = () => `Basic ${Buffer.from(`${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`).toString("base64")}`;

// ---------- Tokens ----------

type Tokens = { access_token: string; refresh_token: string; expires_in: number };
async function tokenCall(body: Record<string, string>): Promise<Tokens> {
  const res = await send(TOKEN, { method: "POST", headers: { Authorization: basic(), Accept: "application/json" }, body: new URLSearchParams(body) });
  const b = (await res.json().catch(() => ({}))) as Partial<Tokens> & { error?: string };
  if (res.ok && b.access_token && b.refresh_token) return b as Tokens;
  // Only "invalid_grant" means that the connection has ended. A wrong secret on our side must not disconnect every customer.
  throw new BooksError(b.error === "invalid_grant" ? "broken" : "temporary", `QuickBooks refused the connection (${b.error ?? res.status}).`);
}
const stored = (t: Tokens) => ({ accessToken: seal(t.access_token), refreshToken: seal(t.refresh_token), accessUntil: new Date(Date.now() + (t.expires_in - 120) * 1000) });

// QuickBooks can send a new refresh token with every answer, so the row is locked while one is fetched.
async function accessToken(companyId: string, old?: string): Promise<{ token: string; realmId: string }> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM "QuickbooksLink" WHERE "companyId" = ${companyId} FOR UPDATE`;
    const l = await tx.quickbooksLink.findUnique({ where: { companyId } });
    if (!qbConnected(l) || !l.accessToken) throw new BooksError("broken", "QuickBooks is not connected.");
    const token = open(l.accessToken);
    if (token !== old && l.accessUntil && l.accessUntil > new Date()) return { token, realmId: l.realmId };
    const t = await tokenCall({ grant_type: "refresh_token", refresh_token: open(l.refreshToken!) });
    await tx.quickbooksLink.update({ where: { companyId }, data: stored(t) });
    return { token: t.access_token, realmId: l.realmId };
  }, { timeout: 40_000, maxWait: 40_000 });
}

// The connection ended in QuickBooks: remember it and tell the company admins once.
async function markBroken(companyId: string) {
  const { count } = await db.quickbooksLink.updateMany({ where: { companyId, brokenAt: null, refreshToken: { not: null } }, data: { brokenAt: new Date() } });
  if (!count) return;
  const c = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { memberships: { where: { role: { key: "admin" }, user: { isActive: true } }, select: { user: { select: { email: true } } } } } });
  await sendMail({ to: c.memberships.map((m) => m.user.email), subject: "Please connect QuickBooks again", lines: ["Hello,", `QuickBooks no longer accepts the connection of ${c.name}. Until you connect it again, no invoices are sent to QuickBooks and paid ones do not come back.`, "Nothing is lost: waiting invoices are sent as soon as you are connected."], button: { label: "Connect QuickBooks", url: `${APP_URL}/settings/quickbooks` } });
}

// ---------- Calls ----------

// requestId: the same request sent twice, for example after a lost answer, is done once.
type Call = { body?: unknown; file?: { name: string; mime: string; data: Uint8Array; about: { type: string; id: string } }; requestId?: string; query?: Record<string, string> };
type Fault = { type?: string; Error?: { Message?: string; Detail?: string; code?: string }[] };

async function call<T>(token: string, realmId: string, path: string, o: Call): Promise<T> {
  let body: BodyInit | undefined = o.body ? JSON.stringify(o.body) : undefined;
  if (o.file) {
    const f = new FormData(), about = { AttachableRef: [{ EntityRef: { type: o.file.about.type, value: o.file.about.id } }], FileName: o.file.name, ContentType: o.file.mime };
    f.set("file_metadata_01", new Blob([JSON.stringify(about)], { type: "application/json" }), "attachment.json");
    f.set("file_content_01", new Blob([new Uint8Array(o.file.data)], { type: o.file.mime }), o.file.name);
    body = f;
  }
  const res = await send(`${API}/${realmId}/${path}?${new URLSearchParams({ ...o.query, minorversion: "75", ...(o.requestId ? { requestid: o.requestId } : {}) })}`, {
    method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(o.body ? { "Content-Type": "application/json" } : {}) }, body,
  });
  const b = (await res.json().catch(() => ({}))) as { Fault?: Fault; fault?: Fault; AttachableResponse?: { Fault?: Fault }[] };
  // An answer with status 200 can still contain an error.
  const fault = b.Fault ?? b.fault ?? b.AttachableResponse?.find((a) => a.Fault)?.Fault, first = fault?.Error?.[0], code = first?.code ?? "";
  if (res.ok && !fault) return b as T;
  if (res.status === 401 || (res.status === 403 && (code === "3100" || code === "3200"))) throw new BooksError("broken", "QuickBooks no longer accepts the connection.", res.status, code);
  if (res.status === 403 || res.status === 429 || res.status >= 500 || fault?.type === "SystemFault") throw new BooksError("temporary", `QuickBooks is busy (${res.status} ${code}).`, res.status, code);
  throw new BooksError("refused", (first?.Detail || first?.Message || `Error ${res.status}`).slice(0, 400), res.status, code);
}

export async function qb<T>(companyId: string, path: string, o: Call = {}): Promise<T> {
  try {
    let used: string | undefined;
    for (;;) {
      const { token, realmId } = await accessToken(companyId, used);
      try { return await call<T>(token, realmId, path, o); }
      catch (e) { if (!used && e instanceof BooksError && e.status === 401) { used = token; continue; } throw e; }
    }
  } catch (e) {
    if (e instanceof BooksError && e.kind === "broken") await markBroken(companyId);
    throw e;
  }
}
// Text inside a query, such as DisplayName = '...'.
export const quoted = (s: string) => `'${s.replace(/[\\']/g, (c) => `\\${c}`)}'`;
export async function qbQuery<T>(companyId: string, entity: string, where: string): Promise<T[]> {
  const { QueryResponse } = await qb<{ QueryResponse?: Record<string, unknown> }>(companyId, "query", { query: { query: `select * from ${entity} where ${where} maxresults 1000` } });
  return (QueryResponse?.[entity] as T[] | undefined) ?? [];
}

// ---------- Connecting ----------

export type QbAccount = { id: string; number: string | null; name: string; kind: string };
export type BankAccount = { id: string; name: string; card: boolean; currency: string | null };
export type QbLists = { accounts?: QbAccount[]; banks?: BankAccount[] };
export const qbListsOf = (l: { lists: unknown }) => l.lists as QbLists;

type Preferences = { Preferences: { CurrencyPrefs?: { MultiCurrencyEnabled?: boolean; HomeCurrency?: { value?: string } } } };
const money = (p: Preferences) => ({ currency: p.Preferences.CurrencyPrefs?.HomeCurrency?.value ?? "USD", multiCurrency: !!p.Preferences.CurrencyPrefs?.MultiCurrencyEnabled });

export async function readQbLists(companyId: string) {
  const found = await qbQuery<{ Id: string; AcctNum?: string; Name: string; FullyQualifiedName?: string; Classification?: string; AccountType: string; CurrencyRef?: { value: string } }>(companyId, "Account", "Active = true");
  const NOT = ["Bank", "Accounts Payable", "Accounts Receivable", "Credit Card"];
  const accounts = found.filter((a) => ["Expense", "Asset", "Liability"].includes(a.Classification ?? "") && !NOT.includes(a.AccountType)).map((a) => ({ id: a.Id, number: a.AcctNum || null, name: a.FullyQualifiedName ?? a.Name, kind: a.Classification! }))
    .sort((a, b) => (a.number ?? "").localeCompare(b.number ?? "", "en", { numeric: true }) || a.name.localeCompare(b.name, "en"));
  const banks: BankAccount[] = found.filter((a) => ["Bank", "Credit Card"].includes(a.AccountType)).map((a) => ({ id: a.Id, name: a.FullyQualifiedName ?? a.Name, card: a.AccountType === "Credit Card", currency: a.CurrencyRef?.value ?? null })).sort((a, b) => Number(b.card) - Number(a.card) || a.name.localeCompare(b.name, "en"));
  await db.quickbooksLink.update({ where: { companyId }, data: { lists: { accounts, banks }, listsAt: new Date(), ...money(await qb<Preferences>(companyId, "preferences")) } });
}

const revoke = (token: string) => send(REVOKE, { method: "POST", headers: { Authorization: basic(), Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
// Ends the connection in QuickBooks. The choices of the company stay saved.
export async function disconnectQuickbooks(companyId: string) {
  const l = await db.quickbooksLink.findUnique({ where: { companyId } });
  if (!l) return;
  if (l.refreshToken) try { await revoke(open(l.refreshToken)); } catch (e) { if (!(e instanceof BooksError)) throw e; console.error("QuickBooks disconnect:", e.message); }
  await db.quickbooksLink.update({ where: { companyId }, data: { accessToken: null, refreshToken: null, accessUntil: null, brokenAt: null } });
}

// Finishes connecting. "taken": this QuickBooks company already belongs to another company here. "country": not a company in the USA. "other": Xero is connected.
export async function connectQuickbooks(company: { id: string; tenantId: string }, code: string, realmId: string): Promise<"connected" | "failed" | "taken" | "country" | "other"> {
  let t: Tokens, info: { CompanyInfo: { CompanyName: string; Country?: string } }, prefs: Preferences;
  try {
    t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: QB_REDIRECT });
    // The id comes from the address of the page: these calls prove that the tokens really belong to it.
    info = await call(t.access_token, realmId, `companyinfo/${realmId}`, {});
    prefs = await call(t.access_token, realmId, "preferences", {});
  } catch (e) { console.error("QuickBooks connection failed:", e instanceof Error ? e.message : e); return "failed"; }
  // No revoke here: it would also end the connection of the other company.
  if (await db.quickbooksLink.count({ where: { realmId, companyId: { not: company.id }, refreshToken: { not: null } } })) return "taken";
  const refuse = async (why: "country" | "other") => { await revoke(t.refresh_token).catch(() => {}); return why; };
  // Outside the USA every line needs a VAT code of QuickBooks, which the app does not send.
  if (info.CompanyInfo.Country && info.CompanyInfo.Country !== "US") return refuse("country");
  if (await db.xeroLink.count({ where: { companyId: company.id, refreshToken: { not: null } } })) return refuse("other");
  const old = await db.quickbooksLink.findUnique({ where: { companyId: company.id } }), same = old?.realmId === realmId;
  if (qbConnected(old) && !same) await disconnectQuickbooks(company.id);
  const data = { tenantId: company.tenantId, realmId, orgName: info.CompanyInfo.CompanyName, ...money(prefs), brokenAt: null, lookedAt: null, ...stored(t) };
  await db.$transaction([
    db.quickbooksLink.upsert({
      where: { companyId: company.id }, create: { companyId: company.id, ...data },
      // Connected again after a break: invoices of the time between are still sent.
      update: { ...data, ...(same && qbConnected(old) ? {} : { connectedAt: new Date() }), ...(same ? {} : { accounts: {}, defaultAccount: null, taxAccount: null, lists: {} }) },
    }),
    ...(same ? [] : [db.quickbooksVendor.deleteMany({ where: { companyId: company.id } })]),
  ]);
  await forgetSent(company.id, QB + realmId);
  if (!same) await forgetExpenseAccounts(company.id);
  try { await readQbLists(company.id); } catch (e) { console.error("QuickBooks lists:", e instanceof Error ? e.message : e); /* the next run reads them again */ }
  return "connected";
}
