"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { adminCompanies, booksOn } from "@/lib/books-access";
import { BooksError } from "@/lib/books";
import { syncBooks } from "@/lib/books-sync";
import { db } from "@/lib/db";
import { disconnectQuickbooks, qbConnected, qbListsOf, readQbLists } from "@/lib/quickbooks";
import { qbAccountFor } from "@/lib/quickbooks-sync";

export async function quickbooksSettings(fd: FormData) {
  const user = await requireUser(), companyId = String(fd.get("companyId") ?? ""), op = String(fd.get("op") ?? "save");
  if (!booksOn(user, "quickbooks") || !adminCompanies(user).some((c) => c.id === companyId)) redirect("/dashboard");
  const back = (p: Record<string, string>): never => redirect(`/settings/quickbooks?${new URLSearchParams({ company: companyId, ...p })}`);
  const log = (action: string, details = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `quickbooks.${action}`, entityType: "Company", entityId: companyId, details });
  const link = await db.quickbooksLink.findUnique({ where: { companyId } });
  if (!qbConnected(link)) return back({ error: "Connect QuickBooks first." });

  if (op === "disconnect") {
    await disconnectQuickbooks(companyId);
    await log("disconnected");
    return back({ qb: "disconnected" });
  }
  if (op === "copy" || op === "read") {
    try { await readQbLists(companyId); } catch (e) {
      if (!(e instanceof BooksError)) throw e;
      return back({ error: e.kind === "broken" ? "QuickBooks no longer accepts the connection. Please connect it again." : "QuickBooks does not answer right now. Please try again in a few minutes." });
    }
    if (op === "read") return back({ msg: "The accounts are up to date." });
    const lists = qbListsOf(await db.quickbooksLink.findUniqueOrThrow({ where: { companyId } })), here = await db.glAccount.findMany({ where: { companyId }, select: { code: true, name: true } });
    // Only accounts for costs; what is already here stays as it is. Many companies use no account numbers: then the id of QuickBooks is the code.
    const missing = (lists.accounts ?? []).filter((a) => a.kind === "Expense" && !here.some((g) => g.code === a.number || g.name.trim().toLowerCase() === a.name.trim().toLowerCase()));
    const { count } = await db.glAccount.createMany({ data: missing.map((a) => ({ tenantId: user.tenantId, companyId, code: a.number ?? `Q${a.id}`, name: a.name.slice(0, 200) })), skipDuplicates: true });
    await log("accounts_copied", { count });
    return back({ msg: count ? `${count} GL account${count === 1 ? "" : "s"} copied from QuickBooks.` : "All cost accounts of QuickBooks are already here." });
  }

  const lists = qbListsOf(link), ids = new Set((lists.accounts ?? []).map((a) => a.id)), accounts: Record<string, string> = {};
  // Only what differs from the automatic choice is saved, so a new account with the same number still works by itself.
  for (const g of await db.glAccount.findMany({ where: { companyId } })) { const v = String(fd.get(`gl_${g.id}`) ?? ""); if (ids.has(v) && v !== qbAccountFor({ accounts: {}, lists }, g)?.id) accounts[g.id] = v; }
  const pick = (name: string) => { const v = String(fd.get(name) ?? ""); return ids.has(v) ? v : null; };
  const data = { sendOn: fd.has("sendOn"), readPaid: fd.has("readPaid"), taxOwnLine: fd.get("tax") === "own", taxAccount: pick("taxAccount"), accounts, defaultAccount: pick("defaultAccount") };
  if (data.taxOwnLine && !data.taxAccount) return back({ error: "Choose the account for the sales tax line. Nothing was saved." });
  // Switched on again: only invoices from now on, as after connecting.
  await db.quickbooksLink.update({ where: { companyId }, data: { ...data, ...(data.sendOn && !link.sendOn ? { connectedAt: new Date() } : {}) } });
  // A missing account may have been the reason why something was not sent.
  await db.invoice.updateMany({ where: { companyId, booksId: null, booksError: { not: null } }, data: { booksError: null, booksAsked: true } });
  await db.expenseClaim.updateMany({ where: { companyId, booksDoneAt: null, booksError: { not: null } }, data: { booksError: null, booksAsked: true } });
  await log("settings", { sendOn: data.sendOn, readPaid: data.readPaid, taxOwnLine: data.taxOwnLine });
  after(() => syncBooks(companyId));
  back({ saved: "your choices" });
}
