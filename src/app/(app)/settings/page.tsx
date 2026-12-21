import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";

const ITEMS = [
  { href: "/settings/users", title: "Users", text: "Add colleagues and give them roles: buyer, manager, director, legal, finance, admin." },
  { href: "/settings/approvals", title: "Approval workflows", text: "Who approves purchase orders (and later contracts and expenses), by amount, category and department." },
  { href: "/settings/company", title: "Company details", text: "Legal details, logo and address printed on POs, PO numbering and the no-approval limit." },
  { href: "/settings/terms", title: "Terms & Conditions", text: "T&C templates printed on purchase orders." },
  { href: "/settings/tax-codes", title: "Tax codes", text: "VAT / KDV / sales tax rates used on purchase order lines." },
  { href: "/settings/categories", title: "Categories", text: "Purchasing categories with codes, used on suppliers and purchase orders." },
  { href: "/settings/payment-terms", title: "Payment terms", text: "Payment terms you can choose on suppliers and purchase orders." },
];

export default async function SettingsPage() {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold text-slate-900">Settings</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        {ITEMS.map((i) => (
          <Link key={i.href} href={i.href} className="rounded-xl border border-slate-200 bg-white p-5 hover:border-blue-300">
            <p className="font-semibold text-blue-700">{i.title}</p>
            <p className="mt-1 text-sm text-slate-600">{i.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
