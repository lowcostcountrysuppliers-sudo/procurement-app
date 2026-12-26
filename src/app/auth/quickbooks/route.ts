import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { mayConnect } from "@/lib/books-access";
import { APP_URL } from "@/lib/email";
import { authorizeUrl, QB_COOKIE } from "@/lib/quickbooks";

// Sends a company admin to QuickBooks to choose the company. The answer comes back to ./callback.
export async function GET(req: Request) {
  const companyId = new URL(req.url).searchParams.get("company") ?? "";
  if (!(await mayConnect(companyId, "quickbooks"))) return Response.redirect(`${APP_URL}/settings`, 303);
  const state = randomBytes(32).toString("base64url");
  (await cookies()).set(QB_COOKIE, JSON.stringify({ state, companyId }), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/auth/quickbooks", maxAge: 900 });
  return new Response(null, { status: 303, headers: { Location: authorizeUrl(state), "Cache-Control": "no-store" } });
}
