"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { adminCompanies, booksOn } from "@/lib/books-access";
import { BooksError } from "@/lib/books";
import { syncBooks } from "@/lib/books-sync";
import { db } from "@/lib/db";
import { connected, disconnectXero, listsOf, readLists } from "@/lib/xero";
import { rateKeys, taxFor } from "@/lib/xero-sync";

export async function xeroSettings(fd: FormData) {
  const user = await requireUser(), companyId = String(fd.get("companyId") ?? ""), op = String(fd.get("op") ?? "save");
  if (!booksOn(user, "xero") || !adminCompanies(user).some((c) => c.id === companyId)) redirect("/dashboard");
  const back = (p: Record<string, string>): never => redirect(`/settings/xero?${new URLSearchParams({ company: companyId, ...p })}`);
  const log = (action: string, details = {}) => audit({ tenantId: user.tenantId, userId: user.id, action: `xero.${action}`, entityType: "Company", entityId: companyId, details });
  const link = await db.xeroLink.findUnique({ where: { companyId } });
  if (!connected(link)) return back({ error: "Connect Xero first." });

  if (op === "disconnect") {
    await disconnectXero(companyId);
    await log("disconnected");
    return back({ xero: "disconnected" });
  }
  if (op === "copy" || op === "read") {
    try { await readLists(companyId); } catch (e) {
      if (!(e instanceof BooksError)) throw e;
      return back({ error: e.kind === "broken" ? "Xero no longer accepts the connection. Please connect it again." : "Xero does not answer right now. Please try again in a few minutes." });
    }
    if (op === "read") return back({ msg: "The accounts and tax rates are up to date." });
    const lists = listsOf(await db.xeroLink.findUniqueOrThrow({ where: { companyId } }));
    // Only accounts for costs; what is already here stays as it is.
    const { count } = await db.glAccount.createMany({ data: (lists.accounts ?? []).filter((a) => a.kind === "EXPENSE").map((a) => ({ tenantId: user.tenantId, companyId, code: a.code, name: a.name.slice(0, 200) })), skipDuplicates: true });
    await log("accounts_copied", { count });
    return back({ msg: count ? `${count} GL account${count === 1 ? "" : "s"} copied from Xero.` : "All cost accounts of Xero are already here." });
  }

  const lists = listsOf(link), codes = new Set((lists.accounts ?? []).map((a) => a.code)), types = new Set((lists.taxes ?? []).map((t) => t.type));
  const gls = await db.glAccount.findMany({ where: { companyId } }), accounts: Record<string, string> = {}, taxes: Record<string, string> = {};
  // Only what differs from the automatic choice is saved, so a new account in Xero with the same code still works by itself.
  for (const g of gls) { const v = String(fd.get(`gl_${g.id}`) ?? ""); if (codes.has(v) && v !== g.code) accounts[g.id] = v; }
  for (const k of await rateKeys(companyId)) { const v = String(fd.get(`tax_${k}`) ?? ""); if (types.has(v) && v !== taxFor({ taxes: {}, lists }, k)?.type) taxes[k] = v; }
  const spare = String(fd.get("defaultAccount") ?? "");
  const data = { sendOn: fd.has("sendOn"), asDraft: fd.get("status") !== "ready", readPaid: fd.has("readPaid"), accounts, taxes, defaultAccount: codes.has(spare) ? spare : null };
  // Switched on again: only invoices from now on, as after connecting.
  await db.xeroLink.update({ where: { companyId }, data: { ...data, ...(data.sendOn && !link.sendOn ? { connectedAt: new Date() } : {}) } });
  // A missing account may have been the reason why something was not sent.
  await db.invoice.updateMany({ where: { companyId, booksId: null, booksError: { not: null } }, data: { booksError: null, booksAsked: true } });
  await db.expenseClaim.updateMany({ where: { companyId, booksDoneAt: null, booksError: { not: null } }, data: { booksError: null, booksAsked: true } });
  await log("settings", { sendOn: data.sendOn, asDraft: data.asDraft, readPaid: data.readPaid });
  after(() => syncBooks(companyId));
  back({ saved: "your choices" });
}
