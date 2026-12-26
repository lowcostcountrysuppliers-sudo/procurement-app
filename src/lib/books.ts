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
export async function forgetSent(companyId: string, org: string) {
  const other = { companyId, OR: [{ booksOrg: null }, { booksOrg: { not: org } }] };
  await db.invoice.updateMany({ where: other, data: { booksId: null, booksOrg: null, booksFor: null, booksFound: false, booksAsked: false, booksError: null } });
  await db.expense.updateMany({ where: { booksId: { not: null }, claim: other }, data: { booksId: null } });
  await db.expenseClaim.updateMany({ where: other, data: { booksId: null, booksOrg: null, booksDoneAt: null, booksAsked: false, booksError: null } });
}
// The accounts that Finance chose for expenses belong to one organisation.
export const forgetExpenseAccounts = (companyId: string) => db.expenseSettings.updateMany({ where: { companyId }, data: { booksCards: false, booksCardAccount: null, booksAdvanceAccount: null } });

// ---------- Employees ----------

export type Person = { id: string; name: string; email: string; employeeNumber: string | null };
// Who gets the money of a claim. "(employee)" keeps the name apart from customers and suppliers, because names are unique in QuickBooks. Never the bank account.
// add: null when the name is already used by somebody else there.
export async function personIn(companyId: string, org: string, currency: string, p: Person, suffix: string, find: (name: string) => Promise<string | null>, add: (name: string) => Promise<string | null>): Promise<string> {
  const key = { companyId, userId: p.id, org, currency }, saved = await db.booksPerson.findUnique({ where: { companyId_userId_org_currency: key } });
  if (saved) return saved.contactId;
  const n = p.name.trim().replace(/[:\t\n\r]+/g, " ").slice(0, 45), clean = (s: string) => s.replace(/[:\s]+/g, "").slice(0, 40);
  for (const name of [`${n} (employee)`, ...(p.employeeNumber ? [`${n} (employee ${clean(p.employeeNumber)})`] : []), `${n} (${clean(p.email)})`].map((x) => x + suffix)) {
    let id = await find(name);
    // Two colleagues with the same name must not share one contact.
    if (id && (await db.booksPerson.count({ where: { companyId, org, contactId: id, userId: { not: p.id } } }))) continue;
    id ??= await add(name);
    if (id) { await db.booksPerson.create({ data: { ...key, contactId: id } }); return id; }
  }
  return no(`${p.name} could not be added in ${programOf(org)}, because the name is already used there.`);
}
export const forgetPerson = (companyId: string, userId: string, org: string) => db.booksPerson.deleteMany({ where: { companyId, userId, org } });
