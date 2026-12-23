import "server-only";
import { redirect } from "next/navigation";
import { currentSessionId, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { platformEmails } from "@/lib/subscription";

export const isPlatformAdmin = (u: { email: string }) => platformEmails().includes(u.email.toLowerCase());

// For the code page: the platform owner, signed in, code not needed yet.
export async function requirePlatformOwner() {
  const user = await requireUser();
  if (!isPlatformAdmin(user)) redirect("/dashboard");
  const sessionId = await currentSessionId();
  const session = await db.session.findUniqueOrThrow({ where: { id: sessionId! } });
  return { user, session };
}

// For every platform page and action: also needs the emailed code, valid for 12 hours.
export async function requirePlatformAdmin() {
  const { user, session } = await requirePlatformOwner();
  if (!session.platformUntil || session.platformUntil < new Date()) redirect("/platform/verify");
  return user;
}
