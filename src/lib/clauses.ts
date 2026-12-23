import "server-only";
import { db } from "@/lib/db";
import { asTermDefs, asTermValues, termKey, termsFromBody, type TermDef } from "@/lib/contracts";

type Def = { title: string; body: string; terms?: Partial<TermDef & { label: string }>[] };

// Standard clauses every company starts with (plain, general wording; companies edit them in Settings).
export const DEFAULT_CLAUSES: Def[] = [
  { title: "Parties and contract details", body: "This {Contract type} (contract number {Contract number}) is made between {Company} (\"Buyer\") and {Supplier}, {Supplier address} (\"Seller\").\nCategory: {Category}." },
  { title: "Scope", body: "Seller supplies the products and/or services described here: {Scope description}.\nThe items and prices are listed in the price list attached to this contract." , terms: [{ label: "Scope description", type: "longtext", help: "What the supplier delivers, in a few sentences" }] },
  { title: "Term", body: "This contract is effective from {Effective date} and ends on {End date}.\nEither party may end it at the end date by giving {Notice days} days' written notice." },
  { title: "Price", body: "Prices are as listed in the attached price list, in {Currency}. They are fixed until {Price fixed until}.\nAny price change needs the written agreement of both parties.", terms: [{ label: "Price fixed until", type: "date" }] },
  { title: "Price reductions", body: "Prices are reduced by {Yearly price reduction (%)}% on each anniversary of the effective date.", terms: [{ label: "Yearly price reduction (%)", type: "number", required: false }] },
  { title: "Quantity and forecasts", body: "Buyer intends to buy about {Planned volume} during the term. Buyer shares a rolling forecast of {Forecast horizon}. Forecasts are for planning only and are not orders.", terms: [{ label: "Planned volume", help: "e.g. 70% of our needs, or 500,000 pcs per year" }, { label: "Forecast horizon", type: "list", options: ["4 weeks", "8 weeks", "3 months", "6 months", "12 months"] }] },
  { title: "Lead time", body: "The lead time is {Lead time (days)} days from the date of the purchase order to delivery at Buyer's named place of delivery.", terms: [{ label: "Lead time (days)", type: "number" }] },
  { title: "On-time delivery", body: "Deliveries are on time when they arrive within the window of {Delivery window}. Seller keeps an on-time delivery rate of at least {On-time delivery target (%)}% per month. Delivery terms: {Incoterm}.", terms: [{ label: "Delivery window", help: "e.g. 3 working days early, 2 days late" }, { label: "On-time delivery target (%)", type: "number" }] },
  { title: "Late delivery charges", body: "If a delivery is late, Seller ships the goods by express transport at its own cost when Buyer asks. Buyer may deduct {Late delivery charge (%)}% from the invoiced price of each late shipment.", terms: [{ label: "Late delivery charge (%)", type: "number" }] },
  { title: "Quality", body: "Seller keeps defective parts below {Quality target (PPM)} parts per million. Costs of checking, sorting, returning or replacing defective goods are paid by Seller.", terms: [{ label: "Quality target (PPM)", type: "number", required: false }] },
  { title: "Business review", body: "The parties meet {Business review frequency} to review performance (quality, delivery, cost) and improvement actions.", terms: [{ label: "Business review frequency", type: "list", options: ["monthly", "quarterly", "twice a year", "yearly"] }] },
  { title: "Packaging and invoicing", body: "Packaging: {Packaging requirements}.\nInvoices show the purchase order number, item codes, quantities and prices.", terms: [{ label: "Packaging requirements", required: false }] },
  { title: "Safety stock", body: "Seller keeps a safety stock equal to {Safety stock} of Buyer's forecast consumption, at Seller's cost.", terms: [{ label: "Safety stock", type: "list", options: ["2 weeks", "1 month", "2 months", "3 months"], required: false }] },
  { title: "Tooling", body: "Tooling paid by Buyer remains Buyer's property. Seller keeps it in good condition, insures it, marks it as Buyer's property, uses it only for Buyer and returns it on request.\nTooling cost: {Tooling cost}.", terms: [{ label: "Tooling cost", required: false, help: "Amount and who pays it, or 'not applicable'" }] },
  { title: "Payment terms", body: "Payment is due {Payment terms} from the receipt of a correct invoice." },
  { title: "Terms and conditions", body: "Buyer's general purchasing terms and conditions apply to every order under this contract. If they conflict with this contract, this contract prevails." },
];

// The tenant's clause library; the standard clauses are added the first time.
export async function getClauses(tenantId: string, all = false) {
  if (!(await db.contractClause.count({ where: { tenantId } }))) {
    await db.contractClause.createMany({ data: DEFAULT_CLAUSES.map((c, i) => ({ tenantId, title: c.title, body: c.body, sortOrder: (i + 1) * 10, terms: (c.terms ?? []).map((t) => ({ type: "text", required: true, ...t })) })) });
  }
  return db.contractClause.findMany({ where: { tenantId, ...(all ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
}

export const asIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

// Template text from an intro and clauses: "# 1. Scope" headings, numbered in order.
export function composeBody(intro: string | null, clauses: { title: string; body: string }[]) {
  const parts = clauses.map((c, i) => `# ${i + 1}. ${c.title}\n${c.body.trim()}`);
  return [intro?.trim(), ...parts].filter(Boolean).join("\n\n");
}

// Rebuild clause-based templates (after a clause or template changed), keeping term settings.
export async function recomposeTemplates(tenantId: string, onlyTemplateId?: string) {
  const [templates, clauses] = await Promise.all([
    db.contractTemplate.findMany({ where: { tenantId, ...(onlyTemplateId ? { id: onlyTemplateId } : {}) } }),
    db.contractClause.findMany({ where: { tenantId } }),
  ]);
  const byId = new Map(clauses.map((c) => [c.id, c]));
  for (const t of templates) {
    if (!Array.isArray(t.clauseIds)) continue; // a free-text template
    const ids = asIds(t.clauseIds);
    const used = ids.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c && c.isActive);
    const body = composeBody(t.intro, used);
    // term settings: template's own first, then the clauses' defaults
    const defaults = [...asTermDefs(t.terms), ...used.flatMap((c) => asTermDefs(c.terms))];
    await db.contractTemplate.update({ where: { id: t.id }, data: { body: body || "(no clauses yet)", terms: termsFromBody(body, defaults) } });
  }
}

// The terms of one contract: its template's terms, plus any {Terms} in the latest text (e.g. from clauses added
// from the library), plus terms already answered. Library clause settings (type, help) are reused.
export async function contractTermDefs(c: { tenantId: string; terms: unknown; template: { terms: unknown } | null }, latestText: string | null | undefined): Promise<TermDef[]> {
  const base = asTermDefs(c.template?.terms);
  const keys = new Set(base.map((d) => termKey(d.label)));
  const lib = (await db.contractClause.findMany({ where: { tenantId: c.tenantId }, select: { terms: true } })).flatMap((x) => asTermDefs(x.terms));
  const libByKey = new Map(lib.map((d) => [termKey(d.label), d]));
  const text = (latestText ?? "").replace(/\{([^{}]{1,120})\}/g, (_m, k: string) => `{${k.replace(/\s+/g, " ").trim()}}`);
  const extra = termsFromBody(text, lib).filter((d) => !keys.has(termKey(d.label)));
  extra.forEach((d) => keys.add(termKey(d.label)));
  // Answered earlier but no longer in the text (e.g. its clause was removed): kept visible, never required.
  const answered = Object.entries(asTermValues(c.terms)).filter(([k, v]) => !keys.has(k) && v.trim()).map(([k]) => ({ ...(libByKey.get(k) ?? { label: k.charAt(0).toUpperCase() + k.slice(1), type: "text" as const }), required: false }));
  return [...base, ...extra, ...answered];
}
