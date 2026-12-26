import "server-only";
import { BooksError, forgetPerson, no, personIn, type Person } from "@/lib/books";
import type { BooksInvoice as Inv, Driver, Sent } from "@/lib/books-sync";
import type { ClaimDriver, ClaimLine } from "@/lib/claims-sync";
import { db } from "@/lib/db";
import { claimPdf } from "@/lib/expense-pdf";
import { moduleOn } from "@/lib/modules";
import { round2 } from "@/lib/po";
import { listsOf, quoted, readLists, xero, xeroDate, xeroReady, type XeroLists, type XeroTax } from "@/lib/xero";
import type { XeroLink } from "@/generated/prisma/client";

// What Xero needs: accounts, VAT, contacts and documents. When something is sent is decided in books-sync.ts.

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
  const [codes, addresses] = await Promise.all([db.taxCode.findMany({ where: { companyId, isActive: true } }), db.deliveryAddress.findMany({ where: { companyId, isActive: true } })]);
  const rates = [...new Set([0, ...addresses.map((a) => Number(a.taxRate)), ...codes.filter((c) => c.kind !== "REVERSE_CHARGE").map((c) => Number(c.ratePercent))])].sort((a, b) => b - a).map(String);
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

async function findDoc(companyId: string, at: ReturnType<typeof place>, contact: string, number: string, total: number, currency: string, whose: string) {
  const where = `Type=="${at.type}" AND ${at.no}==${quoted(number)} AND Contact.ContactID==guid("${contact}")`;
  const there = ((await xero<Record<string, Doc[]>>(companyId, `${at.path}?${new URLSearchParams({ where, page: "1" })}`))[at.path] ?? []).filter((d) => !gone(d));
  const same = there.find((d) => Math.abs(d.Total - total) < 0.005 && d.CurrencyCode === currency);
  if (!same && there.length) return no(`Xero already has ${at.path === "CreditNotes" ? "credit note" : "bill"} ${number} of ${whose} with another amount (${there[0].Total.toLocaleString("en-GB", { minimumFractionDigits: 2 })} ${there[0].CurrencyCode}). Please check it in Xero.`);
  return same?.[at.id] ?? null;
}

async function sendDocument(companyId: string, inv: Inv) {
  const link = await db.xeroLink.findUniqueOrThrow({ where: { companyId } }), at = place(inv), day = (d: Date) => d.toISOString().slice(0, 10);
  let contact = await findContact(companyId, inv.supplier!);
  if (contact) {
    // Already typed in Xero, or sent just before the answer got lost? Then it must not be there twice.
    const same = await findDoc(companyId, at, contact, inv.number!, Number(inv.total), inv.currencyCode, "this supplier");
    if (same) return { id: same, found: true };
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
    if (e instanceof BooksError && e.kind === "refused" && /contact/i.test(e.message)) await db.xeroContact.deleteMany({ where: { companyId, supplierId: inv.supplierId! } });
    throw e;
  }
  return {
    id, found: false, as: link.asDraft ? "draft" : "ready to pay",
    file: async () => {
      const file = await db.invoiceFile.findFirst({ where: { invoiceId: inv.id, isMain: true } });
      if (file) await xero(companyId, `${at.path}/${id}/Attachments/${encodeURIComponent(fileName(inv.number!, file.mime))}`, { method: "PUT", file: { data: file.data, mime: file.mime }, idempotencyKey: `file-${file.id}-${id}` });
    },
  };
}
export const fileName = (number: string, mime: string) => `${number.replace(/[^\w.-]+/g, "-")}.${mime === "application/pdf" ? "pdf" : mime.split("/")[1]}`;

const read = async (companyId: string, i: { kind: string; booksId: string | null }) => {
  const at = place(i);
  try { return (await xero<Record<string, Doc[]>>(companyId, `${at.path}/${i.booksId}`))[at.path][0]; }
  catch (e) { if (e instanceof BooksError && e.status === 404) return null; throw e; }
};
const partlyPaid = (d: Doc) => d.Status === "PAID" || !!d.AmountPaid || !!d.AmountCredited || (d.RemainingCredit !== undefined && d.Status === "AUTHORISED" && d.RemainingCredit < d.Total - 0.004);

async function removeDocument(companyId: string, inv: Sent) {
  const at = place(inv), doc = await read(companyId, inv);
  if (doc) await xero(companyId, `${at.path}/${inv.booksId}`, { method: "POST", body: { [at.path]: [{ [at.id]: inv.booksId, Status: doc.Status === "AUTHORISED" ? "VOIDED" : "DELETED" }] } });
}

const paid: Driver["paid"] = async ({ companyId, lookedAt }, open) => {
  const out: Awaited<ReturnType<Driver["paid"]>> = [];
  const take = (docs: Doc[], id: "InvoiceID" | "CreditNoteID") => {
    for (const d of docs) {
      if (d.Status === "PAID") out.push({ booksId: d[id]!, on: xeroDate(d.FullyPaidOnDate) ?? new Date(new Date().toISOString().slice(0, 10)) });
      else if (gone(d)) out.push({ booksId: d[id]!, on: "gone" });
    }
  };
  const bills = open.filter((i) => i.kind === "INVOICE").map((i) => i.booksId);
  for (let i = 0; i < bills.length; i += 40) take((await xero<{ Invoices: Doc[] }>(companyId, `Invoices?${new URLSearchParams({ IDs: bills.slice(i, i + 40).join(","), page: "1" })}`)).Invoices, "InvoiceID");
  // Credit notes cannot be asked for by a list of ids, so the app reads those that changed since the last look.
  if (open.some((i) => i.kind === "CREDIT_NOTE")) {
    const since = lookedAt && new Date(lookedAt.getTime() - 3_600_000);
    for (let page = 1; page <= 10; page++) {
      const { CreditNotes } = await xero<{ CreditNotes: Doc[] }>(companyId, `CreditNotes?${new URLSearchParams({ where: 'Type=="ACCPAYCREDIT"', page: String(page) })}`, { since });
      take(CreditNotes, "CreditNoteID");
      if (CreditNotes.length < 100) break;
    }
  }
  return out;
};

// ---------- Expense claims ----------

const iso = (d: Date) => d.toISOString().slice(0, 10);
const claimItems = (link: XeroLink, lines: ClaimLine[]) => lines.map((l) => ({
  Description: l.text.slice(0, 4000), Quantity: 1, UnitAmount: l.net, LineAmount: l.net, TaxAmount: l.vat,
  AccountCode: accountFor(link, l.gl)?.code ?? no(`GL account ${l.gl.code} has no account in Xero. A company admin chooses it under Settings, Xero.`),
  TaxType: taxFor(link, String(l.rate))?.type ?? no(`The VAT for ${l.rate}% is missing. A company admin chooses it under Settings, Xero.`),
}));
const personContact = (companyId: string, org: string, p: Person) => personIn(companyId, org, "XXX", p, "",
  async (name) => (await xero<{ Contacts: Contact[] }>(companyId, `Contacts?${new URLSearchParams({ where: `Name==${quoted(name)}`, summaryOnly: "true" })}`)).Contacts.find((c) => c.ContactStatus === "ACTIVE")?.ContactID ?? null,
  async (name) => {
    try { return (await xero<{ Contacts: Contact[] }>(companyId, "Contacts", { method: "PUT", body: { Contacts: [{ Name: name, EmailAddress: p.email }] } })).Contacts[0].ContactID; }
    catch (e) { if (e instanceof BooksError && e.kind === "refused" && /already|unique/i.test(e.message)) return null; throw e; } // an archived contact keeps its name
  });

type Payment = { BankTransactionID: string; Status: string; Total: number; IsReconciled?: boolean };
const RIGHTS = "Xero must allow card payments once. A company admin clicks \"Connect again\" under Settings, Xero.";
const claims: ClaimDriver = {
  async bill(companyId, c, lines, advanceAccount) {
    const link = await db.xeroLink.findUniqueOrThrow({ where: { companyId } }), lists = listsOf(link), at = place({ kind: "INVOICE" }), advance = Number(c.advance);
    const items = claimItems(link, lines);
    if (advance > 0) items.push({
      Description: "Money paid in advance, taken off", Quantity: 1, UnitAmount: -advance, LineAmount: -advance, TaxAmount: 0,
      AccountCode: lists.accounts?.find((a) => a.code === advanceAccount)?.code ?? no("Choose the account for money paid in advance under Settings."),
      TaxType: lists.taxes?.find((t) => t.type === "NONE")?.type ?? taxFor(link, "0")?.type ?? no("The VAT for 0% is missing. A company admin chooses it under Settings, Xero."),
    });
    const contact = await personContact(companyId, link.orgId, c.user), total = round2(Number(c.payable) - advance);
    const file = async (id: string) => { await xero(companyId, `Invoices/${id}/Attachments/${c.number}.pdf`, { method: "PUT", file: { data: await claimPdf(c.id), mime: "application/pdf" }, idempotencyKey: `claim-${c.id}-${id}` }); };
    const same = await findDoc(companyId, at, contact, c.number, total, c.currencyCode, c.user.name);
    if (same) return { id: same, file: () => file(same) };
    try {
      const made = await xero<{ Invoices: Doc[] }>(companyId, "Invoices", { method: "PUT", idempotencyKey: `${c.id}-${c.updatedAt.getTime()}`, body: { Invoices: [{
        Type: at.type, Contact: { ContactID: contact }, InvoiceNumber: c.number, Reference: c.title.slice(0, 255), Date: iso(c.approvedAt!), DueDate: iso(c.dueOn ?? c.approvedAt!),
        CurrencyCode: c.currencyCode, LineAmountTypes: "Exclusive", Status: link.asDraft ? "DRAFT" : "AUTHORISED", LineItems: items,
      }] } });
      const id = made.Invoices[0].InvoiceID!;
      return { id, as: link.asDraft ? "draft" : "ready to pay", file: () => file(id) };
    } catch (e) {
      if (e instanceof BooksError && e.kind === "refused" && /contact/i.test(e.message)) await forgetPerson(companyId, c.userId, link.orgId);
      throw e;
    }
  },
  async card(companyId, c, e, lines, number, account) {
    const link = await db.xeroLink.findUniqueOrThrow({ where: { companyId } }), bank = listsOf(link).banks?.find((b) => b.id === account) ?? no("The account of the company card is no longer in Xero. Choose it again under Settings.");
    if (!link.cardRights) return no(RIGHTS);
    if (bank.currency && bank.currency !== c.currencyCode) return no(`The card account "${bank.name}" is in ${bank.currency}, but this claim is in ${c.currencyCode}. Please type this card payment in Xero.`);
    const items = claimItems(link, lines), total = Number(e.companyAmount);
    const file = async (id: string) => {
      const f = await db.expenseFile.findUnique({ where: { expenseId: e.id } });
      if (f) await xero(companyId, `BankTransactions/${id}/Attachments/${encodeURIComponent(fileName(number, f.mime))}`, { method: "PUT", file: { data: f.data, mime: f.mime }, idempotencyKey: `card-${e.id}-${id}` });
    };
    // Sent just before the answer got lost? Then it must not be there twice.
    const where = `Type=="SPEND" AND Reference==${quoted(number)} AND BankAccount.AccountID==guid("${account}")`;
    const same = (await xero<{ BankTransactions: Payment[] }>(companyId, `BankTransactions?${new URLSearchParams({ where, page: "1" })}`)).BankTransactions.find((p) => p.Status !== "DELETED" && Math.abs(p.Total - total) < 0.005);
    const id = same?.BankTransactionID ?? (await xero<{ BankTransactions: Payment[] }>(companyId, "BankTransactions", { method: "PUT", idempotencyKey: `${e.id}-${c.updatedAt.getTime()}`, body: { BankTransactions: [{
      Type: "SPEND", Contact: { Name: (e.merchant ?? c.user.name).trim().slice(0, 255) }, BankAccount: { AccountID: account }, Reference: number, Date: iso(e.spentOn ?? c.approvedAt!), LineAmountTypes: "Exclusive", Status: "AUTHORISED",
      LineItems: items.map((i) => ({ ...i, Description: `${i.Description}, card of ${c.user.name}` })),
    }] } })).BankTransactions[0].BankTransactionID;
    return { id, file: () => file(id) };
  },
  async cardState(companyId, id) {
    if (!(await db.xeroLink.count({ where: { companyId, cardRights: true } }))) return no(RIGHTS);
    try {
      const p = (await xero<{ BankTransactions: Payment[] }>(companyId, `BankTransactions/${id}`)).BankTransactions[0];
      return p.Status === "DELETED" ? "gone" : p.IsReconciled ? "fixed" : "open";
    } catch (e) { if (e instanceof BooksError && e.status === 404) return "gone"; throw e; }
  },
  removeCard: (companyId, id) => xero(companyId, `BankTransactions/${id}`, { method: "POST", body: { BankTransactions: [{ BankTransactionID: id, Status: "DELETED" }] } }),
};

const USED = { refreshToken: { not: null }, tenant: { NOT: { OR: [{ modulesOff: { has: "xero" } }, { modulesOff: { hasEvery: ["invoices", "expenses"] } }] } } };
export const xeroProgram: Driver = {
  program: "Xero", readLists, send: sendDocument, remove: removeDocument, paid, claims,
  async link(companyId) {
    const l = xeroReady() ? await db.xeroLink.findFirst({ where: { companyId, ...USED }, include: { tenant: { select: { modulesOff: true } } } }) : null;
    return l && {
      program: "Xero", companyId, org: l.orgId, sendOn: l.sendOn, readPaid: l.readPaid, connectedAt: l.connectedAt, listsAt: l.listsAt, lookedAt: l.lookedAt, broken: !!l.brokenAt, invoices: moduleOn(l.tenant, "invoices"), expenses: moduleOn(l.tenant, "expenses"),
      page: (i) => `https://go.xero.com/organisationlogin/default.aspx?${l.shortCode ? `shortcode=${encodeURIComponent(l.shortCode)}&` : ""}redirecturl=/${i.kind === "CARD" ? "Bank/ViewTransaction.aspx?bankTransactionID" : i.kind === "CREDIT_NOTE" ? "AccountsPayable/ViewCreditNote.aspx?creditNoteID" : "AccountsPayable/Edit.aspx?InvoiceID"}=${i.booksId}`,
    };
  },
  companies: async () => (xeroReady() ? (await db.xeroLink.findMany({ where: { brokenAt: null, ...USED }, select: { companyId: true } })).map((l) => l.companyId) : []),
  looked: (companyId) => db.xeroLink.update({ where: { companyId }, data: { lookedAt: new Date() } }),
  async state(companyId, inv) { const d = await read(companyId, inv); return !d || gone(d) ? "gone" : partlyPaid(d) ? "paid" : "open"; },
};
