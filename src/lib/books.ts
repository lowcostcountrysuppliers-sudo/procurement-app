import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { db } from "@/lib/db";

// What the links to accounting programs have in common. A company uses one of them at a time.
export type Program = "Xero" | "QuickBooks";
// Where an invoice was sent. Ids of QuickBooks companies carry a prefix, those of Xero do not.
export const QB = "qb-";
export const programOf = (org: string | null): Program => (org?.startsWith(QB) ? "QuickBooks" : "Xero");

// temporary: try again later. refused: the program says why, somebody has to change something. broken: connect again.
export class BooksError extends Error {
  constructor(public kind: "temporary" | "refused" | "broken", message: string, public status = 0, public code = "") { super(message); }
}
export const no = (text: string): never => { throw new BooksError("refused", text); };

// Tokens are encrypted in the database with a key made from the client secret.
export function tokenBox(secret: () => string, purpose: string) {
  const key = () => Buffer.from(hkdfSync("sha256", secret(), "", purpose, 32));
  return {
    seal(text: string) {
      const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv), body = Buffer.concat([c.update(text, "utf8"), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
    },
    open(sealed: string) {
      try {
        const b = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
      } catch { throw new BooksError("broken", "The saved connection cannot be read."); }
    },
  };
}

export async function send(program: Program, url: string, init: RequestInit) {
  try { return await fetch(url, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(25_000) }); }
  catch (e) { throw new BooksError("temporary", `${program} did not answer (${e instanceof Error ? e.name : "unknown"}).`); }
}

// Another program or organisation than before: invoices sent to the old one count as not sent. Only new ones go by themselves.
export const forgetSent = (companyId: string, org: string) => db.invoice.updateMany({ where: { companyId, OR: [{ booksOrg: null }, { booksOrg: { not: org } }] }, data: { booksId: null, booksOrg: null, booksFor: null, booksFound: false, booksAsked: false, booksError: null } });
