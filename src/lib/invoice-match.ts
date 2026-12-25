// Compares an invoice with the order and with the goods that arrived. No database here, so every rule can be tested alone.

export type Rules = { pricePct: number; priceMax: number; qtyPct: number; rounding: number }; // amounts in the currency of the invoice
export type OrderFacts = {
  ordered: number; price: number; uom: string;
  good: number; damaged: number; // arrived so far
  before: number; // quantity on earlier invoices of the same order line
  needsReceipt: boolean; nothingMore: boolean;
};
export type Issue = "PRICE" | "QTY" | "EXTRA";
// The result for one order line (or for one invoice line that is not on an order).
export type Check = {
  state: "OK" | "DIFF" | "WAIT"; issues: Issue[]; waiting: boolean; // waiting: part of the goods is not here yet
  qty: number; net: number; price: number; uom: string | null;
  ordered: number | null; orderPrice: number | null; good: number | null; damaged: number; before: number;
  pct: number; tooMuch: number; notHere: number; excess: number; // excess: quantity that should not be on the invoice
  lower: boolean; rounding: boolean; with?: number[]; // lines of the invoice that belong to the same order line
};

export const cents = (n: number) => Math.round((n + Math.sign(n) * 1e-9) * 100) / 100;
const qtyRound = (n: number) => Math.round(n * 10_000) / 10_000;
// The price per unit behind a line total, with as few decimals as possible: 3 pieces for 10.00 are 3.3333.
export function priceOf(net: number, qty: number) {
  if (!qty) return 0;
  const exact = net / qty;
  for (let d = 2; d < 6; d++) { const p = Number(exact.toFixed(d)); if (Math.abs(p * qty - net) < 0.005) return p; }
  return Number(exact.toFixed(6));
}

export function compare(lines: { qty: number; net: number; uom: string | null }[], order: OrderFacts | null, r: Rules): Check {
  const qty = qtyRound(lines.reduce((a, l) => a + l.qty, 0)), net = cents(lines.reduce((a, l) => a + l.net, 0)), price = priceOf(net, qty), uom = lines[0]?.uom ?? order?.uom ?? null;
  const base = { qty, net, price, uom, ordered: null, orderPrice: null, good: null, damaged: 0, before: 0, pct: 0, tooMuch: 0, notHere: 0, excess: 0, lower: false, rounding: false, waiting: false, issues: [] as Issue[] };
  if (!order) {
    // Discounts and cents of rounding are fine. Everything else that nobody ordered has to be decided.
    const small = Math.abs(net) <= Math.max(r.rounding, 0.05) + 1e-9;
    return small || net < 0 ? { ...base, state: "OK", rounding: small } : { ...base, state: "DIFF", issues: ["EXTRA"], tooMuch: net, excess: qty };
  }
  const o = { ...base, ordered: order.ordered, orderPrice: order.price, good: order.needsReceipt ? order.good : null, damaged: order.damaged, before: order.before };
  const issues: Issue[] = [];
  const more = net - order.price * qty, eps = 0.01 * lines.length + 1e-6, pct = order.price > 0 ? (price / order.price - 1) * 100 : more > eps ? 100 : 0;
  // Finance chooses how far a price may differ, up or down. 0 is an exact match.
  const small = Math.abs(pct) <= r.pricePct + 1e-9 && Math.abs(more) <= r.priceMax + 1e-9;
  const dearer = more > eps && !small;
  if (dearer) issues.push("PRICE");

  const limit = 1 + r.qtyPct / 100, all = order.before + qty, arrived = order.good + order.damaged;
  const allowed = Math.max(0, qtyRound((order.needsReceipt ? Math.min(order.good, order.ordered) : order.ordered) * limit - order.before));
  const over = Math.max(0, qtyRound(qty - allowed));
  // Not here yet, but it was ordered and can still come: the invoice waits. Otherwise the buyer decides.
  const tooMany = Math.min(qty, Math.max(0, qtyRound(all - order.ordered * limit)));
  const missing = order.needsReceipt && !order.nothingMore ? Math.min(qtyRound(over - tooMany), Math.max(0, qtyRound(all - tooMany - arrived * limit))) : 0;
  const waiting = missing > 0, unitCost = dearer ? order.price : price;
  const excess = waiting ? tooMany : over;
  if (excess > 0) issues.push("QTY");
  const tooMuch = cents((dearer ? more : 0) + excess * unitCost);
  return { ...o, state: issues.length ? "DIFF" : waiting ? "WAIT" : "OK", issues, waiting, pct: Math.round(pct * 10) / 10, tooMuch, notHere: cents(missing * price), excess, lower: more < -eps && !small };
}

export type Decision = "ACCEPT" | "REJECT" | "HOLD";
export type Judged = { check: Check; decision: Decision | null; decidedDiff: number };

// What an earlier decision still means after a new comparison, for example because goods arrived.
export function keepDecision(before: Check | null, now: Check, decision: Decision | null, decidedDiff: number): Decision | null {
  if (!decision || decision === "HOLD") return decision;
  if (before && before.state !== "OK" && now.state === "OK") return null; // solved
  if (decision === "ACCEPT" && amountAt(now) > decidedDiff + 0.01) return null; // it became more
  return decision;
}
// The amount a decision is about.
export const amountAt = (c: Check) => (c.state === "WAIT" ? c.notHere : c.tooMuch);
export const creditWanted = (c: Check) => (c.state === "OK" ? c.net : amountAt(c));

export type Outcome = { status: "DIFFERENCE" | "ON_HOLD" | "IN_APPROVAL" | "WAITING_GOODS" | "WAITING_CREDIT" | "READY"; difference: number; accepted: number; wanted: number };
// Where the invoice goes now.
export function outcome(list: Judged[], o: { buyerMax: number; approvedDiff: number; credited: number; rounding: number }): Outcome {
  const open = list.filter((j) => j.check.state === "DIFF" && !j.decision);
  const accepted = cents(list.filter((j) => j.decision === "ACCEPT" && j.check.state !== "OK").reduce((a, j) => a + j.decidedDiff, 0));
  const wanted = cents(list.filter((j) => j.decision === "REJECT").reduce((a, j) => a + creditWanted(j.check), 0));
  const difference = cents(open.reduce((a, j) => a + j.check.tooMuch, 0) + list.filter((j) => j.decision === "HOLD" || j.decision === "REJECT").reduce((a, j) => a + creditWanted(j.check), 0));
  const status = open.length ? "DIFFERENCE" : list.some((j) => j.decision === "HOLD") ? "ON_HOLD"
    : accepted > o.buyerMax + 0.004 && accepted > o.approvedDiff + 0.004 ? "IN_APPROVAL"
    : list.some((j) => j.check.waiting && j.decision !== "REJECT" && !(j.check.state === "WAIT" && j.decision === "ACCEPT")) ? "WAITING_GOODS"
    : wanted > 0 && o.credited < wanted - o.rounding - 0.004 ? "WAITING_CREDIT" : "READY";
  return { status, difference, accepted, wanted };
}

export const numberKey = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/^0+(?=.)/, "");

export const INVOICE_STATUS = {
  DRAFT: { label: "Please check", tone: "slate" }, DIFFERENCE: { label: "Difference", tone: "red" }, WAITING_GOODS: { label: "Goods not here yet", tone: "amber" }, ON_HOLD: { label: "On hold", tone: "amber" },
  WAITING_CREDIT: { label: "Waiting for a credit note", tone: "amber" }, IN_APPROVAL: { label: "In approval", tone: "blue" }, REJECTED: { label: "Rejected", tone: "red" }, READY: { label: "Ready to pay", tone: "green" },
  PAID: { label: "Paid", tone: "slate" }, CANCELLED: { label: "Cancelled", tone: "slate" },
} as const;
export type InvoiceStatusKey = keyof typeof INVOICE_STATUS;
export const APPROVAL_CHOICES = [
  { key: "MANAGER", label: "A manager" }, { key: "FINANCE", label: "Finance" }, { key: "MANAGER_FINANCE", label: "A manager, then Finance" },
] as const;

// Work is confirmed, not received. Known by the unit of the order line.
const SERVICE = new Set("h hr hrs hour hours std stunde stunden day days tag tage week weeks woche month months monat monate monthly year years jahr jahre service services srv dienstleistung hizmet saat gun ay yil psch pauschal lump lumpsum flat le job visit".split(" "));
export const isService = (uom: string) => SERVICE.has(uom.toLowerCase().replace(/ü/g, "u").replace(/ı/g, "i").replace(/[^\p{L}]/gu, ""));

// Which order line an invoice line means: by part number, then by description, then by price and quantity.
export type OrderLine = { key: string; itemNo: string | null; supplierPartNo: string | null; description: string; quantity: number; unitPrice: number };
const words = (s: string) => new Set(s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/×/g, "x").replace(/[ø⌀](?=\s*\d)/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0));
const alike = (a: Set<string>, b: Set<string>) => { let n = 0; for (const w of a) if (b.has(w)) n++; return a.size + b.size ? (2 * n) / (a.size + b.size) : 0; };
export function matchLines(lines: { itemNo: string | null; supplierPartNo: string | null; description: string; quantity: number; net: number }[], orders: OrderLine[], rounding = 1): (string | null)[] {
  const used = new Set<string>();
  const scored = lines.flatMap((l, i) => {
    const mine = [l.itemNo, l.supplierPartNo].flatMap((x) => (x ? [numberKey(x)] : [])).filter((x) => x.length > 1), text = words(l.description), price = priceOf(l.net, l.quantity);
    return orders.map((o) => {
      const theirs = [o.itemNo, o.supplierPartNo].flatMap((x) => (x ? [numberKey(x)] : [])).filter((x) => x.length > 1);
      const same = mine.some((m) => theirs.includes(m)), inText = !mine.length && theirs.some((t) => t.length > 3 && numberKey(l.description).includes(t));
      const like = alike(text, words(o.description)), money = Math.abs(price - o.unitPrice) < 0.005 + o.unitPrice * 0.001, count = l.quantity === o.quantity;
      return { i, key: o.key, sure: same || inText || like >= 0.6 || (like >= 0.3 && money && count), score: (same ? 10 : inText ? 8 : 0) + like * 5 + (money ? 1 : 0) + (count ? 0.5 : 0) };
    });
  }).filter((x) => x.sure).sort((a, b) => b.score - a.score);
  const out: (string | null)[] = lines.map(() => null);
  for (const s of scored) if (!out[s.i] && !used.has(s.key)) { out[s.i] = s.key; used.add(s.key); }
  // The same order line can be on the invoice more than once, for example one line per delivery.
  for (const s of scored) if (!out[s.i]) out[s.i] = s.key;
  // One line left on both sides, and the money fits.
  const left = lines.flatMap((l, i) => (!out[i] && Math.abs(l.net) > rounding ? [i] : [])), free = orders.filter((o) => !used.has(o.key));
  if (left.length === 1 && free.length === 1 && Math.abs(priceOf(lines[left[0]].net, lines[left[0]].quantity) - free[0].unitPrice) <= free[0].unitPrice * 0.15) out[left[0]] = free[0].key;
  return out;
}
