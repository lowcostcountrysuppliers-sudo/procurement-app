import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hash, verify } from "@node-rs/argon2";
import { db } from "@/lib/db";
import { accessBlock } from "@/lib/subscription";
import { PERMISSION_MODULE, moduleOn } from "@/lib/modules";

const SESSION_COOKIE = "session";
const SESSION_DAYS = 14;

export const hashPassword = (password: string) => hash(password);
export const verifyPassword = (passwordHash: string, password: string) => verify(passwordHash, password);

// The cookie holds a random token; the database stores only its SHA-256 hash.
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.session.create({ data: { id: hashToken(token), userId, expiresAt } });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { id: hashToken(token) } });
  store.delete(SESSION_COOKIE);
}

// The database id of the current login session.
export async function currentSessionId() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? hashToken(token) : null;
}

export async function getCurrentUser() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { id: hashToken(token) },
    include: {
      user: {
        include: {
          tenant: true,
          memberships: { include: { company: true, role: true } },
        },
      },
    },
  });
  if (!session || session.expiresAt < new Date() || !session.user.isActive || (await accessBlock(session.user.tenant))) return null;
  return session.user;
}

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

// The Supplier Master (menu, list, supplier page, export) is for the people who manage suppliers: buyers and company admins.
export const canOpenSuppliers = (user: CurrentUser) => hasPermission(user, "supplier.manage");

export function hasPermission(user: CurrentUser, permission: string, companyId?: string) {
  // A module the customer does not have switched on gives nobody access.
  const mod = PERMISSION_MODULE[permission];
  if (mod && !moduleOn(user.tenant, mod)) return false;
  return user.memberships.some(
    (m) => (!companyId || m.companyId === companyId) && m.role.permissions.includes(permission),
  );
}
