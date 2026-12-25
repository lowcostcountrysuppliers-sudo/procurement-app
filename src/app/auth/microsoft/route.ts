import { cookies } from "next/headers";
import { FLOW_COOKIE, microsoftReady, startFlow, type Mode } from "@/lib/microsoft";
import { APP_URL } from "@/lib/email";

// Sends the browser to Microsoft. The answer comes back to ./callback.
export async function GET(req: Request) {
  if (!microsoftReady()) return Response.redirect(`${APP_URL}/login`, 303);
  const asked = new URL(req.url).searchParams.get("mode");
  const mode: Mode = asked === "connect" || asked === "link" ? asked : "login";
  const { flow, url } = startFlow(mode);
  (await cookies()).set(FLOW_COOKIE, JSON.stringify(flow), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/auth/microsoft", maxAge: 600 });
  return new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "no-store" } });
}
