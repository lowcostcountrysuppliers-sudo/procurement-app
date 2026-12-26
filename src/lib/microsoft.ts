import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { APP_URL } from "@/lib/email";
import { moduleOn } from "@/lib/modules";

// "Sign in with Microsoft" (OpenID Connect, code flow with PKCE). One free app registration in Microsoft Entra
// serves all customers; each customer connects its own directory under Settings, Microsoft 365.
// "organizations" lets in work and school accounts only, no private Microsoft accounts.
const authority = () => (process.env.MS_AUTHORITY || "https://login.microsoftonline.com/organizations").replace(/\/$/, "");
const ISSUER = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;
export const REDIRECT_URI = `${APP_URL}/auth/microsoft/callback`;
export const FLOW_COOKIE = "ms_flow";

export const microsoftReady = () => !!(process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET);

// login: anybody on the login page. connect: a company admin connects the directory. link: a signed-in person adds their account.
export type Mode = "login" | "connect" | "link";
export type Flow = { mode: Mode; state: string; nonce: string; verifier: string };

export function startFlow(mode: Mode) {
  const random = () => randomBytes(32).toString("base64url");
  const flow: Flow = { mode, state: random(), nonce: random(), verifier: random() };
  const url = `${authority()}/oauth2/v2.0/authorize?${new URLSearchParams({
    client_id: process.env.MS_CLIENT_ID!, response_type: "code", response_mode: "query", redirect_uri: REDIRECT_URI, scope: "openid profile email",
    state: flow.state, nonce: flow.nonce, code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"), code_challenge_method: "S256", prompt: "select_account",
  })}`;
  return { flow, url };
}

export type MsPerson = { tid: string; oid: string; emails: string[] };

// Swaps the code for the ID token. The token comes straight from Microsoft over HTTPS, so its source is proven by
// the connection (OpenID Connect Core 3.1.3.7, point 6). The claims are still checked. Returns null when anything is wrong.
export async function finishFlow(code: string, flow: Flow): Promise<MsPerson | null> {
  try {
    const res = await fetch(`${authority()}/oauth2/v2.0/token`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ client_id: process.env.MS_CLIENT_ID!, client_secret: process.env.MS_CLIENT_SECRET!, grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: flow.verifier }),
    });
    const body = (await res.json()) as { id_token?: string; error?: string; error_codes?: number[] };
    if (!res.ok || !body.id_token) { console.error("Microsoft sign-in failed:", body.error, body.error_codes); return null; }
    const c = JSON.parse(Buffer.from(body.id_token.split(".")[1], "base64url").toString()) as Record<string, unknown>;
    const text = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : "");
    const tid = text("tid"), oid = text("oid");
    if (!tid || !oid || c.aud !== process.env.MS_CLIENT_ID || c.iss !== ISSUER(tid) || c.nonce !== flow.nonce || typeof c.exp !== "number" || c.exp * 1000 < Date.now() - 300_000) {
      console.error("Microsoft sign-in failed: the token did not fit the request");
      return null;
    }
    return { tid, oid, emails: [...new Set([text("preferred_username"), text("email")].map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))] };
  } catch (e) {
    console.error("Microsoft sign-in failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

// Passwords are only off while the Microsoft sign-in really works, so nobody is locked out by a missing setting.
export const passwordsOff = (t: { modulesOff: string[]; msTenantId: string | null; msSignIn: boolean; msPasswordsOff: boolean }) => microsoftReady() && moduleOn(t, "microsoft") && !!t.msTenantId && t.msSignIn && t.msPasswordsOff;
