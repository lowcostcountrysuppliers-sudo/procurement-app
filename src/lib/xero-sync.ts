import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { markPaid } from "@/lib/invoices";
import { round2 } from "@/lib/po";
import { blockedTenantIds } from "@/lib/subscription";
import { listsOf, quoted, readLists, xero, xeroDate, XeroError, xeroReady, type XeroLists, type XeroTax } from "@/lib/xero";
import type { Prisma, XeroLink } from "@/generated/prisma/client";

// Keeps Xero in step with the invoices of a company:
// - ready invoices and credit notes are sent, once each;
// - one that is opened again, rejected or cancelled here is removed there, and sent again when it is ready again;
// - one that is paid there becomes paid here.
// Every run starts from what is saved, so a run that was cut off is simply finished by the next one.

const PER_RUN = 12; // new invoices per run: Xero allows 60 calls a minute, and one invoice needs about 5
const DONE = ["READY", "PAID"] as const;

const INCLUDE = { supplier: true, lines: { orderBy: { lineNo: "asc" }, include: { glAccount: true, po: { select: { number: true, lines: { select: { lineNo: true, taxRate: true, taxCode: { select: { kind: true } } } } } } } } } satisfies Prisma.InvoiceInclude;
type Inv = Prisma.InvoiceGetPayload<{ include: typeof INCLUDE }>;

// ---------- Which account and which VAT in Xero ----------

export const accountFor = (link: { accounts: unknown; lists: unknown }, gl: { id: string; code: string }) => {
  const list = listsOf(link).accounts ?? [], chosen = (link.accounts as Record<string, string>)[gl.id];
  return list.find((a) => a.code === chosen) ?? list.find((a) => a.code === gl.code) ?? null;
};

// The usual VAT of a purchase with this rate; not the ones for machines, imports or reverse charge.
export function usualTax(lists: XeroLists, rate: number): XeroTax | null {
  const score = (t: XeroTax) => (/^INPUT/.test(t.type) ? 3 : 0) + (/expense|purchase/i.test(t.name) ? 2 : 0) + (rate === 0 && t.type === "ZERORATEDINPUT" ? 4 : 0) + (t.type === "NONE" ? 1 : 0) - (/capital|import|reverse|ecacq|\bec\b/i.test(`${t.name} ${t.type}`) ? 5 : 0);
  return (lists.taxes ?? []).filter((t) => Math.abs(t.rate - rate) < 0.001).sort((a, b) => score(b) - score(a))[0] ?? null;
}
export const taxFor = (link: { taxes: unknown; lists: unknown }, key: string) => {
  const lists = listsOf(link), chosen = (link.taxes as Record<string, string>)[key];
  return lists.taxes?.find((t) => t.type === chosen) ?? (key === "RC" ? null : usualTax(lists, Number(key)));
};
// The rates to choose for under Settings: the tax codes of the company and 0%.
export async function rateKeys(companyId: string) {
  const codes = await db.taxCode.findMany({ where: { companyId, isActive: true } });
  const rates = [...new Set([0, ...codes.filter((c) => c.kind !== "REVERSE_CHARGE").map((c) => Number(c.ratePercent))])].sort((a, b) => b - a).map(String);
  return codes.some((c) => c.kind === "REVERSE_CHARGE") ? [...rates, "RC"] : rates;
}

// An invoice only has the total VAT. One rate for all lines if that fits, otherwise the rates of the order lines.
export function lineRates(inv: { net: unknown; vat: unknown; lines: { lineTotal: unknown; poLineNo: number | null; po: { lines: { lineNo: number; taxRate: unknown; taxCode: { kind: string } | null }[] } | null }[] }, rates: number[]): string[] | null {
  const net = Number(inv.net), vat = Number(inv.vat), n = Math.max(1, inv.lines.length), slack = 0.01 * (n + 2) + 1e-6;
  const ordered = inv.lines.map((l) => l.po?.lines.find((p) => p.lineNo === l.poLineNo));
  if (Math.abs(vat) < 0.005) return Array(n).fill(inv.lines.length && ordered.every((o) => o?.taxCode?.kind === "REVERSE_CHARGE") ? "RC" : "0");
  const off = (r: number) => Math.abs((net * r) / 100 - vat), one = rates.filter((r) => r > 0 && off(r) <= slack).sort((a, b) => off(a) - off(b))[0];
  if (one !== undefined) return Array(n).fill(String(one));
  if (!ordered.length || ordered.some((o) => !o)) return null;
  const each = ordered.map((o) => Number(o!.taxRate));
  return Math.abs(inv.lines.reduce((a, l, i) => a + (Number(l.lineTotal) * each[i]) / 100, 0) - vat) <= slack ? each.map(String) : null;
}

const no = (text: string): never => { throw new XeroError("refused", text); };

export function lineItems(inv: Inv, link: XeroLink) {
  const lists = listsOf(link), rates = [...new Set((lists.taxes ?? []).map((t) => t.rate))];
  const spare = lists.accounts?.find((a) => a.code === link.defaultAccount)?.code ?? null;
  const keys = lineRates(inv, rates);
  if (!keys) return no(`The VAT is not one single rate (${(Math.round((Number(inv.vat) / Number(inv.net)) * 1000) / 10).toLocaleString("en-GB")}% of the amount). Please type this one in Xero, then click Try again: the app finds it there.`);
  const taxes = keys.map((k) => taxFor(link, k) ?? (k === "RC" ? no("Choose the VAT for reverse charge under Settings, Xero.") : no(`Choose the VAT for ${Number(k)}% under Settings, Xero.`)));
  const source = inv.lines.length ? inv.lines : [null], net = Number(inv.net);
  const items = source.map((l, i) => {
    const amount = l ? Number(l.lineTotal) : net, qty = l ? Number(l.quantity) : 1, unit = qty ? Math.round((amount / qty) * 10_000) / 10_000 : 0;
    const account = l?.glAccount ? accountFor(link, l.glAccount)?.code ?? no(`GL account ${l.glAccount.code} has no account in Xero. Choose it under Settings, Xero.`) : spare ?? no("A line has no GL account. Choose an account for such lines under Settings, Xero.");
    const text = l ? [`${l.description}${l.itemNo ? ` (${l.itemNo})` : ""}`, l.po?.number].filter(Boolean).join(", ") : `Credit note ${inv.number}`;
    // Xero multiplies quantity and price itself. Where that would not give the amount of the invoice, the quantity goes into the text.
    const fits = qty > 0 && round2(qty * unit) === round2(amount);
    return { Description: (fits ? text : `${text}, ${qty.toLocaleString("en-GB")} ${l?.uom ?? ""}`.trim()).slice(0, 4000), Quantity: fits ? qty : 1, UnitAmount: fits ? unit : amount, LineAmount: amount, AccountCode: account, TaxType: taxes[i].type, TaxAmount: round2((amount * Number(keys[i] === "RC" ? 0 : keys[i])) / 100) };
  });
  // Cents: the VAT of the lines must be the VAT of the invoice, and all together the total.
  const biggest = items.reduce((a, b) => (Math.abs(b.LineAmount) > Math.abs(a.LineAmount) ? b : a));
  biggest.TaxAmount = round2(biggest.TaxAmount + Number(inv.vat) - items.reduce((a, x) => a + x.TaxAmount, 0));
  const rest = round2(Number(inv.total) - Number(inv.vat) - items.reduce((a, x) => a + x.LineAmount, 0));
  if (rest) items.push({ Description: "Rounding", Quantity: 1, UnitAmount: rest, LineAmount: rest, AccountCode: spare ?? biggest.AccountCode, TaxType: biggest.TaxType, TaxAmount: 0 });
  return items;
}

// ---------- One invoice ----------

type Doc = { InvoiceID?: string; CreditNoteID?: string; Status: string; Total: number; CurrencyCode: string; AmountPaid?: number; AmountCredited?: number; RemainingCredit?: number; FullyPaidOnDate?: string };
const place = (i: { kind: string }) => (i.kind === "CREDIT_NOTE" ? { path: "CreditNotes", id: "CreditNoteID", no: "CreditNoteNumber", type: "ACCPAYCREDIT" } as const : { path: "Invoices", id: "InvoiceID", no: "InvoiceNumber", type: "ACCPAY" } as const);
const gone = (d: Doc) => ["DELETED", "VOIDED"].includes(d.Status);
const note = (inv: { id: string; tenantId: string; number: string | null }, action: string, details: Record<string, string> = {}) => audit({ tenantId: inv.tenantId, action: `invoice.${action}`, entityType: "Invoice", entityId: inv.id, details: { number: inv.number ?? "", ...details } });

type Contact = { ContactID: string; Name: string; ContactStatus: string };
async function findContact(companyId: string, s: NonNullable<Inv["supplier"]>) {
  const saved = await db.xeroContact.findUnique({ where: { companyId_supplierId: { companyId, supplierId: s.id } } });
  if (saved) return saved.contactId;
  // The VAT number is the surest sign, then the exact name.
  for (const where of [s.vatNumber && `TaxNumber==${quoted(s.vatNumber.trim())}`, `Name==${quoted(s.name.trim())}`]) {
    if (!where) continue;
    const found = (await xero<{ Contacts: Contact[] }>(companyId, `Contacts?${new URLSearchParams({ where, summaryOnly: "true" })}`)).Contacts.filter((c) => c.ContactStatus === "ACTIVE");
    if (found.length === 1) return keepContact(companyId, s.id, found[0].ContactID);
  }
  return null;
}
async function keepContact(companyId: string, supplierId: string, contactId: string) {
  await db.xeroContact.upsert({ where: { companyId_supplierId: { companyId, supplierId } }, create: { companyId, supplierId, contactId }, update: { contactId } });
  return contactId;
}
// The bank account is never sent: a wrong or changed account must not travel into the payment run by itself.
async function addContact(companyId: string, s: NonNullable<Inv["supplier"]>) {
  const address = [s.addressLine1, s.addressLine2, s.city, s.postalCode].some(Boolean);
  const { Contacts } = await xero<{ Contacts: Contact[] }>(companyId, "Contacts", { method: "PUT", idempotencyKey: `contact-${s.id}-${s.updatedAt.getTime()}`, body: { Contacts: [{
    Name: s.name.trim(), ...(s.email ? { EmailAddress: s.email } : {}), ...(s.vatNumber ? { TaxNumber: s.vatNumber.trim() } : {}),
    ...(address ? { Addresses: [{ AddressType: "POBOX", AddressLine1: s.addressLine1 ?? "", AddressLine2: s.addressLine2 ?? "", City: s.city ?? "", PostalCode: s.postalCode ?? "", Country: s.countryCode ?? "" }] } : {}),
  }] } });
  return keepContact(companyId, s.id, Contacts[0].ContactID);
}

async function sendOne(link: XeroLink, inv: Inv) {
  const { companyId } = link, at = place(inv), day = (d: Date) => d.toISOString().slice(0, 10);
  const sent = (id: string, found: boolean) => db.invoice.update({ where: { id: inv.id }, data: { xeroId: id, xeroOrg: link.orgId, xeroFor: inv.checkedAt, xeroFound: found, xeroError: null } });
  let contact = await findContact(companyId, inv.supplier!);
  if (contact) {
    // Already typed in Xero, or sent just before the answer got lost? Then it must not be there twice.
    const where = `Type=="${at.type}" AND ${at.no}==${quoted(inv.number!)} AND Contact.ContactID==guid("${contact}")`;
    const there = ((await xero<Record<string, Doc[]>>(companyId, `${at.path}?${new URLSearchParams({ where, page: "1" })}`))[at.path] ?? []).filter((d) => !gone(d));
    const same = there.find((d) => Math.abs(d.Total - Number(inv.total)) < 0.005 && d.CurrencyCode === inv.currencyCode);
    if (same) {
      const id = same[at.id]!;
      if (await db.invoice.count({ where: { companyId, xeroId: id, id: { not: inv.id } } })) return no("Xero has only one bill with this number, and it belongs to another invoice here.");
      await sent(id, true);
      return note(inv, "xero_found");
    }
    if (there.length) return no(`Xero already has ${inv.kind === "CREDIT_NOTE" ? "credit note" : "bill"} ${inv.number} of this supplier with another amount (${there[0].Total.toLocaleString("en-GB", { minimumFractionDigits: 2 })} ${there[0].CurrencyCode}). Please check it in Xero.`);
  }
  const lines = lineItems(inv, link);
  contact ??= await addContact(companyId, inv.supplier!);
  const body = { [at.path]: [{
    Type: at.type, Contact: { ContactID: contact }, [at.no]: inv.number, Date: day(inv.invoiceDate!), ...(inv.dueOn && inv.kind === "INVOICE" ? { DueDate: day(inv.dueOn) } : {}),
    CurrencyCode: inv.currencyCode, LineAmountTypes: "Exclusive", Status: link.asDraft ? "DRAFT" : "AUTHORISED", LineItems: lines,
  }] };
  let id: string;
  try {
    const made = await xero<Record<string, Doc[]>>(companyId, `${at.path}?unitdp=4`, { method: "PUT", idempotencyKey: `${inv.id}-${inv.updatedAt.getTime()}`, body });
    id = made[at.path][0][at.id]!;
  } catch (e) {
    // The contact may have been archived or merged in Xero: look for it again next time.
    if (e instanceof XeroError && e.kind === "refused" && /contact/i.test(e.message)) await db.xeroContact.deleteMany({ where: { companyId, supplierId: inv.supplierId! } });
    throw e;
  }
  await sent(id, false);
  await note(inv, "xero_sent", { as: link.asDraft ? "draft" : "ready to pay" });
  const file = await db.invoiceFile.findFirst({ where: { invoiceId: inv.id, isMain: true } });
  if (!file) return;
  try {
    const name = `${inv.number!.replace(/[^\w.-]+/g, "-")}.${file.mime === "application/pdf" ? "pdf" : file.mime.split("/")[1]}`;
    await xero(companyId, `${at.path}/${id}/Attachments/${encodeURIComponent(name)}`, { method: "PUT", file: { data: file.data, mime: file.mime }, idempotencyKey: `file-${file.id}-${id}` });
  } catch (e) {
    if (!(e instanceof XeroError)) throw e;
    await note(inv, "xero_no_file", { why: e.message });
  }
}

const read = async (companyId: string, i: { kind: string; xeroId: string | null }) => {
  const at = place(i);
  try { return (await xero<Record<string, Doc[]>>(companyId, `${at.path}/${i.xeroId}`))[at.path][0]; }
  catch (e) { if (e instanceof XeroError && e.status === 404) return null; throw e; }
};
const partlyPaid = (d: Doc) => d.Status === "PAID" || !!d.AmountPaid || !!d.AmountCredited || (d.RemainingCredit !== undefined && d.Status === "AUTHORISED" && d.RemainingCredit < d.Total - 0.004);

async function removeOne(companyId: string, inv: { id: string; tenantId: string; number: string | null; kind: string; xeroId: string | null; xeroFound: boolean }) {
  if (!inv.xeroFound) {
    const at = place(inv), doc = await read(companyId, inv);
    if (doc && !gone(doc)) {
      if (partlyPaid(doc)) return no("It was changed here, but it is already paid in Xero. Please correct it in Xero.");
      await xero(companyId, `${at.path}/${inv.xeroId}`, { method: "POST", body: { [at.path]: [{ [at.id]: inv.xeroId, Status: doc.Status === "AUTHORISED" ? "VOIDED" : "DELETED" }] } });
      await note(inv, "xero_removed");
    }
  }
  await db.invoice.update({ where: { id: inv.id }, data: { xeroId: null, xeroOrg: null, xeroFor: null, xeroFound: false, xeroAsked: true } });
}

// ---------- A run for one company ----------

const active = (companyId: string) => (xeroReady() ? db.xeroLink.findFirst({ where: { companyId, refreshToken: { not: null }, brokenAt: null, tenant: { NOT: { modulesOff: { hasSome: ["xero", "invoices"] } } } } }) : null);

type Result = { sent: number; paid: number; problem?: string };
type Options = { look?: boolean; again?: string };

async function run(companyId: string, o: Options): Promise<Result> {
  const out: Result = { sent: 0, paid: 0 };
  let link = await active(companyId);
  if (!link) return { ...out, problem: "Xero is not connected. A company admin connects it under Settings, Xero." };
  const mine = { companyId, xeroOrg: link.orgId, xeroId: { not: null } };
  // A problem that only somebody can solve is written on the invoice; anything else ends this run and is tried again later.
  const each = async (id: string, work: () => Promise<unknown>) => {
    try { await work(); return true; } catch (e) {
      if (!(e instanceof XeroError) || e.kind !== "refused") throw e;
      await db.invoice.update({ where: { id }, data: { xeroError: e.message } });
      return false;
    }
  };
  try {
    if (!link.listsAt || (o.look && Date.now() - link.listsAt.getTime() > 86_400_000)) { await readLists(companyId); link = (await active(companyId))!; }
    if (o.again) {
      const inv = await db.invoice.findFirst({ where: { ...mine, id: o.again } });
      if (inv) { const doc = await read(companyId, inv); if (!doc || gone(doc)) await db.invoice.update({ where: { id: inv.id }, data: { xeroId: null, xeroOrg: null, xeroFor: null, xeroFound: false } }); }
    }
    const changed = await db.invoice.findMany({ where: { ...mine, xeroError: null, OR: [{ status: { notIn: [...DONE] } }, { NOT: { xeroFor: { equals: db.invoice.fields.checkedAt } } }] }, take: 30 });
    for (const inv of changed) await each(inv.id, () => removeOne(companyId, inv));

    const waiting = await db.invoice.findMany({
      where: { companyId, status: { in: [...DONE] }, xeroId: null, xeroError: null, supplierId: { not: null }, ...waitingFor(link) },
      include: INCLUDE, orderBy: { readyAt: "asc" }, take: PER_RUN,
    });
    for (const inv of waiting) if (await each(inv.id, () => sendOne(link!, inv))) out.sent++;

    if (o.look) {
      if (link.readPaid) out.paid = await lookPaid(link, mine);
      await db.xeroLink.update({ where: { companyId }, data: { lookedAt: new Date() } });
    }
  } catch (e) {
    if (!(e instanceof XeroError)) throw e;
    console.error("Xero:", e.message);
    out.problem = e.kind === "broken" ? "Xero no longer accepts the connection. A company admin connects it again under Settings, Xero." : "Xero does not answer right now. The app tries again by itself.";
  }
  return out;
}
export const waitingFor = (link: { sendOn: boolean; connectedAt: Date }) => (link.sendOn ? { OR: [{ xeroAsked: true }, { readyAt: { gte: link.connectedAt } }] } : { xeroAsked: true });

async function lookPaid(link: XeroLink, mine: Prisma.InvoiceWhereInput) {
  const { companyId } = link, open = await db.invoice.findMany({ where: { ...mine, status: "READY", xeroError: null }, select: { id: true, kind: true, xeroId: true } });
  let paid = 0;
  const take = async (docs: Doc[], id: "InvoiceID" | "CreditNoteID") => {
    for (const d of docs) {
      const inv = open.find((i) => i.xeroId === d[id]);
      if (!inv) continue;
      if (d.Status === "PAID") { if (await markPaid(inv.id, companyId, xeroDate(d.FullyPaidOnDate) ?? new Date(new Date().toISOString().slice(0, 10)), null)) paid++; }
      else if (gone(d)) await db.invoice.update({ where: { id: inv.id }, data: { xeroError: "It was deleted in Xero. Try again sends it once more." } });
    }
  };
  const bills = open.filter((i) => i.kind === "INVOICE").map((i) => i.xeroId!);
  for (let i = 0; i < bills.length; i += 40) await take((await xero<{ Invoices: Doc[] }>(companyId, `Invoices?${new URLSearchParams({ IDs: bills.slice(i, i + 40).join(","), page: "1" })}`)).Invoices, "InvoiceID");
  // Credit notes cannot be asked for by a list of ids, so the app reads those that changed since the last look.
  if (open.some((i) => i.kind === "CREDIT_NOTE")) {
    const since = link.lookedAt && new Date(link.lookedAt.getTime() - 3_600_000);
    for (let page = 1; page <= 10; page++) {
      const { CreditNotes } = await xero<{ CreditNotes: Doc[] }>(companyId, `CreditNotes?${new URLSearchParams({ where: 'Type=="ACCPAYCREDIT"', page: String(page) })}`, { since });
      await take(CreditNotes, "CreditNoteID");
      if (CreditNotes.length < 100) break;
    }
  }
  return paid;
}

// One run at a time per company. The page code and the timer are separate bundles, so the list lives on globalThis.
const running = ((globalThis as { xeroRuns?: Map<string, Promise<unknown>> }).xeroRuns ??= new Map());
export async function syncXero(companyId: string, o: Options = {}): Promise<Result> {
  if (!xeroReady() || !companyId) return { sent: 0, paid: 0 };
  const before = running.get(companyId) ?? Promise.resolve();
  const mine = before.catch(() => {}).then(() => run(companyId, o));
  running.set(companyId, mine);
  try { return await mine; }
  catch (e) { console.error("Xero run failed:", e instanceof Error ? e.message : e); return { sent: 0, paid: 0, problem: "Something went wrong with Xero. The app tries again by itself." }; }
  finally { if (running.get(companyId) === mine) running.delete(companyId); }
}

// Timer: sends what is waiting every few minutes, and looks once an hour what is paid.
export async function runXero() {
  if (!xeroReady()) return { sent: 0, paid: 0 };
  const links = await db.xeroLink.findMany({ where: { refreshToken: { not: null }, brokenAt: null, tenantId: { notIn: await blockedTenantIds() }, tenant: { NOT: { modulesOff: { hasSome: ["xero", "invoices"] } } } }, select: { companyId: true, lookedAt: true } });
  const sum = { sent: 0, paid: 0 };
  for (const l of links) {
    const r = await syncXero(l.companyId, { look: !l.lookedAt || Date.now() - l.lookedAt.getTime() > 55 * 60_000 });
    sum.sent += r.sent; sum.paid += r.paid;
  }
  return sum;
}

// Before an invoice is corrected, cancelled or decided again: null, or why that is not possible.
export async function xeroBlocksChange(inv: { companyId: string; kind: string; xeroId: string | null; xeroOrg: string | null }) {
  if (!inv.xeroId) return null;
  const link = await active(inv.companyId);
  if (!link || link.orgId !== inv.xeroOrg) return null;
  try {
    const doc = await read(inv.companyId, inv);
    return doc && partlyPaid(doc) ? "This is already paid in Xero, completely or in part, so it cannot be changed here any more." : null;
  } catch (e) {
    if (!(e instanceof XeroError)) throw e;
    return e.kind === "broken" ? null : "Xero does not answer right now, so the app cannot see if it is already paid. Please try again in a few minutes.";
  }
}

// ---------- What people see ----------

export type XeroState = { state: "in" | "sending" | "error" | "old"; text: string; url?: string };
export function xeroState(link: XeroLink, i: { status: string; kind: string; xeroId: string | null; xeroOrg: string | null; xeroError: string | null; xeroAsked: boolean; readyAt: Date | null }): XeroState | null {
  const url = i.xeroId && i.xeroOrg === link.orgId ? `https://go.xero.com/organisationlogin/default.aspx?${link.shortCode ? `shortcode=${encodeURIComponent(link.shortCode)}&` : ""}redirecturl=/AccountsPayable/${i.kind === "CREDIT_NOTE" ? "ViewCreditNote.aspx?creditNoteID" : "Edit.aspx?InvoiceID"}=${i.xeroId}` : undefined;
  if (i.xeroError) return { state: "error", text: i.xeroError, url };
  if (url) return { state: "in", text: "In Xero", url };
  if (!["READY", "PAID"].includes(i.status)) return null;
  return i.xeroAsked || (link.sendOn && i.readyAt && i.readyAt >= link.connectedAt) ? { state: "sending", text: "Being sent" } : { state: "old", text: link.sendOn ? "From before Xero was connected" : "Not sent" };
}
// For the invoice pages; null when this company does not use Xero.
export async function shownLink(companyId: string) {
  return xeroReady() ? db.xeroLink.findFirst({ where: { companyId, refreshToken: { not: null }, tenant: { NOT: { modulesOff: { hasSome: ["xero", "invoices"] } } } } }) : null;
}
