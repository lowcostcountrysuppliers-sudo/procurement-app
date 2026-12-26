import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { mayConnect } from "@/lib/books-access";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/email";
import { authorizeUrl, XERO_COOKIE } from "@/lib/xero";

// Sends a company admin to Xero to choose the organisation. The answer comes back to ./callback.
export async function GET(req: Request) {
  const companyId = new URL(req.url).searchParams.get("company") ?? "";
  if (!(await mayConnect(companyId, "xero"))) return Response.redirect(`${APP_URL}/settings`, 303);
  const cards = !!(await db.expenseSettings.count({ where: { companyId, booksCards: true, booksFrom: { not: null } } }));
  const state = randomBytes(32).toString("base64url");
  (await cookies()).set(XERO_COOKIE, JSON.stringify({ state, companyId }), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/auth/xero", maxAge: 900 });
  return new Response(null, { status: 303, headers: { Location: authorizeUrl(state, cards), "Cache-Control": "no-store" } });
}
