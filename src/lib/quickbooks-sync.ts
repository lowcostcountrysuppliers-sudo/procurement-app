import "server-only";
import { BooksError, no, QB } from "@/lib/books";
import type { BooksInvoice as Inv, Driver, Sent } from "@/lib/books-sync";
import { db } from "@/lib/db";
import { round2 } from "@/lib/po";
import { qb, QB_PAGES, qbListsOf, qbQuery, quickbooksReady, quoted, readQbLists } from "@/lib/quickbooks";
import { loadConverter } from "@/lib/rates";
import { percent } from "@/lib/tax";
import type { QuickbooksLink } from "@/generated/prisma/client";

// What QuickBooks needs: accounts, sales tax, vendors and documents. When something is sent is decided in books-sync.ts.
// Bills in the USA have no field for sales tax: it is part of the cost of the lines, or a line of its own.

const plain = (s: string) => s.trim().toLowerCase();
// Chosen by an admin, otherwise the same number, otherwise the same name.
export function qbAccountFor(link: { accounts: unknown; lists: unknown }, gl: { id: string; code: string; name: string }) {
  const list = qbListsOf(link).accounts ?? [], chosen = (link.accounts as Record<string, string>)[gl.id];
  const named = list.filter((a) => plain(a.name) === plain(gl.name));
  return list.find((a) => a.id === chosen) ?? list.find((a) => a.number === gl.code) ?? (named.length === 1 ? named[0] : null);
}

// How much of the sales tax belongs to each line: by the rates of the order if they explain it, otherwise by the amounts.
export function shareTax(vat: number, lines: { amount: number; rate: number | null }[]): number[] {
  const byRate = lines.map((l) => (l.amount * (l.rate ?? 0)) / 100), sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
  const explained = lines.every((l) => l.rate !== null) && Math.abs(sum(byRate) - vat) <= 0.01 * (lines.length + 2) + 1e-6;
  const weight = explained ? byRate : lines.map((l) => l.amount), all = sum(weight);
  if (Math.abs(all) < 0.005) return lines.map((_, i) => (i ? 0 : vat));
  const out = weight.map((w) => round2((vat * w) / all)), biggest = weight.reduce((b, w, i) => (Math.abs(w) > Math.abs(weight[b]) ? i : b), 0);
  out[biggest] = round2(out[biggest] + vat - sum(out));
  return out;
}

export function billLines(inv: Inv, link: QuickbooksLink) {
  const accounts = qbListsOf(link).accounts ?? [], known = (id: string | null) => accounts.find((a) => a.id === id)?.id ?? null, spare = known(link.defaultAccount);
  const source = inv.lines.length ? inv.lines : [null], vat = Number(inv.vat), own = link.taxOwnLine && Math.abs(vat) > 0.004;
  const amounts = source.map((l) => ({ amount: l ? Number(l.lineTotal) : Number(inv.net), rate: l?.po ? Number(l.po.lines.find((p) => p.lineNo === l.poLineNo)?.taxRate ?? NaN) : null })).map((a) => ({ ...a, rate: Number.isNaN(a.rate) ? null : a.rate }));
  const tax = own ? amounts.map(() => 0) : shareTax(vat, amounts);
  const line = (Description: string, Amount: number, account: string) => ({ Description: Description.slice(0, 4000), Amount: round2(Amount), DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: account } } });
  const items = source.map((l, i) => {
    const account = l?.glAccount ? qbAccountFor(link, l.glAccount)?.id ?? no(`GL account ${l.glAccount.code} has no account in QuickBooks. Choose it under Settings, QuickBooks.`) : spare ?? no("A line has no GL account. Choose an account for such lines under Settings, QuickBooks.");
    const text = l ? [`${l.description}${l.itemNo ? ` (${l.itemNo})` : ""}`, Number(l.quantity) > 0 && `${Number(l.quantity).toLocaleString("en-GB")} ${l.uom ?? ""}`.trim(), l.po?.number] : [`Credit note ${inv.number}`];
    return line([...text, tax[i] && `incl. sales tax ${tax[i].toFixed(2)}`].filter(Boolean).join(", "), amounts[i].amount + tax[i], account);
  });
  if (own) items.push(line("Sales tax", vat, known(link.taxAccount) ?? no("Choose the account for sales tax under Settings, QuickBooks.")));
  const rest = round2(Number(inv.total) - items.reduce((a, x) => a + x.Amount, 0));
  if (rest) items.push(line("Rounding", rest, spare ?? items[0].AccountBasedExpenseLineDetail.AccountRef.value));
  return items;
}

// ---------- Vendors ----------

type Vendor = { Id: string; DisplayName: string; Active?: boolean; CurrencyRef?: { value: string } };
type Supplier = NonNullable<Inv["supplier"]>;
const vendorName = (s: string) => s.trim().replace(/[:\t\n\r]+/g, " ").slice(0, 90);
const keepVendor = (companyId: string, supplierId: string, currency: string, vendorId: string) => db.quickbooksVendor.upsert({ where: { companyId_supplierId_currency: { companyId, supplierId, currency } }, create: { companyId, supplierId, currency, vendorId }, update: { vendorId } }).then(() => vendorId);

async function findVendor(link: QuickbooksLink, s: Supplier, currency: string) {
  const saved = await db.quickbooksVendor.findUnique({ where: { companyId_supplierId_currency: { companyId: link.companyId, supplierId: s.id, currency } } });
  if (saved) return saved.vendorId;
  const name = vendorName(s.name);
  for (const where of [`DisplayName = ${quoted(name)}`, `CompanyName = ${quoted(name)}`, `DisplayName = ${quoted(`${name} (${currency})`)}`]) {
    const found = (await qbQuery<Vendor>(link.companyId, "Vendor", where)).filter((v) => v.Active !== false && (v.CurrencyRef?.value ?? link.currency) === currency);
    if (found.length === 1) return keepVendor(link.companyId, s.id, currency, found[0].Id);
  }
  return null;
}
// The bank account is never sent: a wrong or changed account must not travel into the payment run by itself.
async function addVendor(link: QuickbooksLink, s: Supplier, currency: string) {
  const name = vendorName(s.name), address = [s.addressLine1, s.addressLine2, s.city, s.postalCode].some(Boolean);
  // Names are unique among customers and vendors together, and a vendor has one currency.
  const names = [...(currency === link.currency ? [name] : []), `${name} (${currency})`, `${name} (supplier ${s.number})`];
  for (const [i, DisplayName] of names.entries()) try {
    const { Vendor } = await qb<{ Vendor: Vendor }>(link.companyId, "vendor", { requestId: `v${i}${currency}-${s.id}-${s.updatedAt.getTime().toString(36)}`, body: {
      DisplayName, CompanyName: name, ...(s.email ? { PrimaryEmailAddr: { Address: s.email } } : {}), ...(link.multiCurrency ? { CurrencyRef: { value: currency } } : {}),
      ...(address ? { BillAddr: { Line1: s.addressLine1 ?? "", Line2: s.addressLine2 ?? "", City: s.city ?? "", PostalCode: s.postalCode ?? "", Country: s.countryCode ?? "" } } : {}),
    } });
    return keepVendor(link.companyId, s.id, currency, Vendor.Id);
  } catch (e) { if (!(e instanceof BooksError) || e.code !== "6240" || i === names.length - 1) throw e; }
  throw new BooksError("refused", "The supplier could not be added in QuickBooks.");
}

// ---------- Bills and vendor credits ----------

type Doc = { Id: string; SyncToken: string; DocNumber?: string; TotalAmt: number; Balance?: number; VendorRef?: { value: string }; CurrencyRef?: { value: string }; LinkedTxn?: { TxnId: string; TxnType: string }[] };
const place = (i: { kind: string }) => (i.kind === "CREDIT_NOTE" ? { path: "vendorcredit", entity: "VendorCredit", name: "credit note" } : { path: "bill", entity: "Bill", name: "bill" });
// QuickBooks keeps 21 characters; the end of a long number tells more than the start. The whole number is in the memo.
const docNumber = (n: string) => n.slice(-21);

async function sendDocument(companyId: string, inv: Inv) {
  const link = await db.quickbooksLink.findUniqueOrThrow({ where: { companyId } }), at = place(inv), day = (d: Date) => d.toISOString().slice(0, 10), currency = inv.currencyCode, foreign = currency !== link.currency;
  if (foreign && !link.multiCurrency) return no(`This invoice is in ${currency}, but your QuickBooks company only uses ${link.currency}. Switch on Multicurrency in QuickBooks, or type this one there.`);
  let vendor = await findVendor(link, inv.supplier!, currency);
  if (vendor) {
    // Already typed in QuickBooks, or sent just before the answer got lost? Then it must not be there twice.
    const there = (await qbQuery<Doc>(companyId, at.entity, `DocNumber = ${quoted(docNumber(inv.number!))}`)).filter((d) => d.VendorRef?.value === vendor);
    const same = there.find((d) => Math.abs(d.TotalAmt - Number(inv.total)) < 0.005);
    if (same) return { id: same.Id, found: true };
    if (there.length) return no(`QuickBooks already has ${at.name} ${inv.number} of this supplier with another amount (${there[0].TotalAmt.toLocaleString("en-GB", { minimumFractionDigits: 2 })} ${currency}). Please check it in QuickBooks.`);
  }
  const Line = billLines(inv, link);
  vendor ??= await addVendor(link, inv.supplier!, currency);
  const rate = foreign ? (await loadConverter([currency, link.currency]))(1, currency, link.currency, inv.invoiceDate!) : null;
  const orders = [...new Set(inv.lines.flatMap((l) => l.po?.number ?? []))];
  let made: Doc;
  try {
    made = (await qb<Record<string, Doc>>(companyId, at.path, { requestId: `${inv.id}-${inv.updatedAt.getTime().toString(36)}`, body: {
      VendorRef: { value: vendor }, DocNumber: docNumber(inv.number!), TxnDate: day(inv.invoiceDate!), ...(inv.dueOn && inv.kind === "INVOICE" ? { DueDate: day(inv.dueOn) } : {}),
      ...(link.multiCurrency ? { CurrencyRef: { value: currency }, ...(rate ? { ExchangeRate: Math.round(rate * 1e6) / 1e6 } : {}) } : {}),
      PrivateNote: [inv.number!.length > 21 && `Number ${inv.number}`, orders.length > 0 && `Order ${orders.join(", ")}`, Number(inv.vat) && `Sales tax ${Number(inv.vat).toFixed(2)} (${percent(Math.round((Number(inv.vat) / (Number(inv.net) || 1)) * 1e5) / 1e3)})`].filter(Boolean).join(". ").slice(0, 4000), Line,
    } }))[at.entity];
  } catch (e) {
    // The vendor may have been merged or made inactive in QuickBooks: look for it again next time.
    if (e instanceof BooksError && e.kind === "refused" && (["2500", "610"].includes(e.code) || /vendor/i.test(e.message))) await db.quickbooksVendor.deleteMany({ where: { companyId, supplierId: inv.supplierId! } });
    throw e;
  }
  return {
    id: made.Id, found: false,
    file: async () => {
      const file = await db.invoiceFile.findFirst({ where: { invoiceId: inv.id, isMain: true } });
      if (file) await qb(companyId, "upload", { requestId: `f-${file.id}-${made.Id}`.slice(0, 50), file: { name: `${inv.number!.replace(/[^\w.-]+/g, "-")}.${file.mime === "application/pdf" ? "pdf" : file.mime.split("/")[1]}`, mime: file.mime, data: file.data, about: { type: at.entity, id: made.Id } } });
    },
  };
}

async function read(companyId: string, i: { kind: string; booksId: string | null }) {
  const at = place(i);
  try { return (await qb<Record<string, Doc>>(companyId, `${at.path}/${i.booksId}`))[at.entity]; }
  catch (e) { if (e instanceof BooksError && (e.status === 404 || e.code === "610")) return null; throw e; }
}
const used = (d: Doc) => d.Balance !== undefined && d.Balance < d.TotalAmt - 0.004, settled = (d: Doc) => d.Balance !== undefined && Math.abs(d.Balance) < 0.005 && d.TotalAmt > 0;

async function removeDocument(companyId: string, inv: Sent) {
  const at = place(inv), doc = await read(companyId, inv);
  if (doc) await qb(companyId, at.path, { query: { operation: "delete" }, body: { Id: doc.Id, SyncToken: doc.SyncToken } });
}

const paid: Driver["paid"] = async ({ companyId }, open) => {
  const out: Awaited<ReturnType<Driver["paid"]>> = [], today = new Date(new Date().toISOString().slice(0, 10)), list = (ids: string[]) => `Id in (${ids.map(quoted).join(", ")})`;
  for (const kind of ["INVOICE", "CREDIT_NOTE"]) {
    const ids = open.filter((i) => i.kind === kind).map((i) => i.booksId);
    for (let i = 0; i < ids.length; i += 40) {
      const part = ids.slice(i, i + 40), docs = await qbQuery<Doc>(companyId, place({ kind }).entity, list(part)), done = docs.filter(settled);
      const payments = (d: Doc) => (d.LinkedTxn ?? []).filter((t) => t.TxnType.startsWith("BillPayment")).map((t) => t.TxnId), all = [...new Set(done.flatMap(payments))];
      const days = new Map<string, string>();
      for (let n = 0; n < all.length; n += 40) for (const p of await qbQuery<{ Id: string; TxnDate?: string }>(companyId, "BillPayment", list(all.slice(n, n + 40)))) if (p.TxnDate) days.set(p.Id, p.TxnDate);
      for (const d of done) { const last = payments(d).flatMap((id) => days.get(id) ?? []).sort().at(-1); out.push({ booksId: d.Id, on: last && new Date(last) < today ? new Date(last) : today }); }
      for (const id of part) if (!docs.some((d) => d.Id === id && d.TotalAmt > 0)) out.push({ booksId: id, on: "gone" });
    }
  }
  return out;
};

const USED = { refreshToken: { not: null }, tenant: { NOT: { modulesOff: { hasSome: ["quickbooks", "invoices"] } } } };
export const quickbooks: Driver = {
  program: "QuickBooks", readLists: readQbLists, send: sendDocument, remove: removeDocument, paid,
  async link(companyId) {
    const l = quickbooksReady() ? await db.quickbooksLink.findFirst({ where: { companyId, ...USED } }) : null;
    return l && { program: "QuickBooks", companyId, org: QB + l.realmId, sendOn: l.sendOn, readPaid: l.readPaid, connectedAt: l.connectedAt, listsAt: l.listsAt, lookedAt: l.lookedAt, broken: !!l.brokenAt, page: (i) => `${QB_PAGES}/${place(i).path}?txnId=${i.booksId}` };
  },
  companies: async () => (quickbooksReady() ? (await db.quickbooksLink.findMany({ where: { brokenAt: null, ...USED }, select: { companyId: true } })).map((l) => l.companyId) : []),
  looked: (companyId) => db.quickbooksLink.update({ where: { companyId }, data: { lookedAt: new Date() } }),
  async state(companyId, inv) { const d = await read(companyId, inv); return !d || d.TotalAmt === 0 ? "gone" : used(d) ? "paid" : "open"; },
};
