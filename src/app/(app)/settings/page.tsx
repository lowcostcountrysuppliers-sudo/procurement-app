import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { adminCompanies } from "@/lib/books-access";
import { usesSalesTax } from "@/lib/tax";
import { moduleOn, type ModuleKey } from "@/lib/modules";
import { emailEnabled } from "@/lib/email";
import { sendTestEmail } from "./actions";

const ITEMS: { href: string; title: string; text: string; module?: ModuleKey | ModuleKey[]; needs?: ModuleKey[]; usa?: true }[] = [
  { href: "/settings/users", title: "Users", text: "Add colleagues and give them roles: buyer, manager, director, legal, finance, admin. Set who their own manager is." },
  { href: "/settings/microsoft", title: "Microsoft 365", text: "Sign in with the work account, and notices in Teams channels.", module: "microsoft" },
  { href: "/settings/xero", title: "Xero", text: "Checked invoices and approved expenses go to your accounts, and paid ones come back.", module: "xero", needs: ["invoices", "expenses"] },
  { href: "/settings/quickbooks", title: "QuickBooks", text: "For companies in the USA: checked invoices and approved expenses go to your accounts, and paid ones come back.", module: "quickbooks", needs: ["invoices", "expenses"] },
  { href: "/settings/approvals", title: "Approval workflows", text: "Who approves purchase orders, contracts, expenses and trips, by amount, category and department." },
  { href: "/settings/company", title: "Company details", text: "Legal details, logo and address printed on POs, PO numbering and the no-approval limit." },
  { href: "/settings/terms", title: "Terms & Conditions", text: "T&C templates printed on purchase orders." },
  { href: "/settings/tax-codes", title: "Tax codes", text: "VAT / KDV / sales tax rates used on purchase order lines and expenses.", module: ["purchase_orders", "expenses"] },
  { href: "/settings/sales-tax", title: "Delivery addresses and sales tax", text: "Where goods are delivered, and the sales tax rate of each place.", module: "purchase_orders", usa: true },
  { href: "/settings/catalog", title: "Catalog", text: "Limit for small requests without the manager, and which price changes count as large.", module: "catalog" },
  { href: "/settings/contract-types", title: "Contract types & templates", text: "NDA, supply agreements, SLA… and the templates that create first drafts.", module: "contracts" },
  { href: "/settings/clauses", title: "Clause library", text: "Standard contract clauses, written once and reused in templates. Add any missing clause.", module: "contracts" },
  { href: "/settings/evaluation", title: "Vendor evaluation", text: "Criteria and weights, who scores them, colour limits and reminders.", module: "evaluations" },
  { href: "/settings/questionnaires", title: "Supplier questionnaires", text: "Yes/No questions suppliers answer through an emailed link.", module: "evaluations" },
  { href: "/settings/categories", title: "Categories", text: "Purchasing categories with codes, used on suppliers and purchase orders." },
  { href: "/settings/codes", title: "GL accounts & cost centres", text: "Your accounting codes for purchase order lines and expenses. Upload them from Excel and decide if they are required.", module: ["purchase_orders", "expenses"] },
  { href: "/settings/tickets", title: "Tickets", text: "Who gets the tickets of each department, the problems people can choose, the morning email and the Monday report.", module: "tickets" },
  { href: "/settings/spend", title: "Spend analysis", text: "Low cost countries and the size groups for suppliers.", module: "spend" },
  { href: "/settings/payment-terms", title: "Payment terms", text: "Payment terms you can choose on suppliers and purchase orders." },
];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ mail?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold text-slate-900">Settings</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        {ITEMS.filter((i) => (!i.module || [i.module].flat().some((m) => moduleOn(user.tenant, m))) && (!i.needs || i.needs.some((m) => moduleOn(user.tenant, m))) && (!i.usa || adminCompanies(user).some((c) => usesSalesTax(c.countryCode)))).map((i) => (
          <Link key={i.href} href={i.href} className="rounded-xl border border-slate-200 bg-white p-5 hover:border-blue-300">
            <p className="font-semibold text-blue-700">{i.title}</p>
            <p className="mt-1 text-sm text-slate-600">{i.text}</p>
          </Link>
        ))}
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <p className="font-semibold text-slate-900">Email</p>
        {emailEnabled() ? (
          <form action={sendTestEmail} className="mt-2 flex flex-wrap items-center gap-3">
            <span className="text-slate-600">Email sending is on. Invites, approval requests and POs to suppliers go out by email.</span>
            <button className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Send me a test email</button>
          </form>
        ) : (
          <p className="mt-1 text-slate-600">Email sending is not set up on the server yet, so nothing is emailed. You can still copy links and passwords from the screen.</p>
        )}
        {sp.mail === "ok" && <p className="mt-2 text-green-700">Test email sent to {user.email}. Check your inbox (and spam folder).</p>}
        {sp.mail === "fail" && <p className="mt-2 text-red-700">The test email could not be sent. Check the email settings on the server.</p>}
      </div>
    </div>
  );
}
