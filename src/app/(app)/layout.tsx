import { canViewContracts } from "@/lib/contracts";
import Link from "next/link";
import { canOpenSuppliers, requireUser, hasPermission } from "@/lib/auth";
import { logout } from "../(auth)/actions";

import { isPlatformAdmin } from "@/lib/platform";
import { lockDate, subscriptionState } from "@/lib/subscription";
import { canViewPOs, formatDate } from "@/lib/po";
import { canViewEvaluations } from "@/lib/evaluations";
import { canShop, canUseCatalog } from "@/lib/catalog";
import { PageHelp } from "@/components/page-help";
import { canViewSpend } from "@/lib/spend";
import { canViewSavings } from "@/lib/savings";
import { expensesOn, isSomeonesManager } from "@/lib/expenses";
import { canReceive } from "@/lib/receipts";
import { canSeeInvoices } from "@/lib/invoices";
import type { CurrentUser } from "@/lib/auth";

// Each menu item is shown only to users whose role allows it. Modules not built yet are shown (greyed) to admins only.
const NAV: { href: string; label: string; soon?: boolean; show: (u: CurrentUser) => boolean | Promise<boolean> }[] = [
  { href: "/dashboard", label: "Dashboard", show: () => true },
  { href: "/suppliers", label: "Supplier Master", show: canOpenSuppliers },
  { href: "/evaluations", label: "Vendor evaluation", show: canViewEvaluations },
  { href: "/catalog", label: "Catalog", show: canShop },
  { href: "/purchase-orders", label: "Purchase orders", show: canViewPOs },
  { href: "/goods-receipt", label: "Goods receipt", show: canReceive },
  { href: "/invoices", label: "Invoices", show: canSeeInvoices },
  { href: "/approvals", label: "Approvals", show: (u) => hasPermission(u, "approval.decide") || hasPermission(u, "finance.export") || isSomeonesManager(u) },
  { href: "/contracts", label: "Contracts", show: canViewContracts },
  { href: "/spend", label: "Spend analysis", show: (u) => canViewSpend(u) || canViewSavings(u) },
  { href: "/expenses", label: "Expenses", show: expensesOn },
  { href: "#", label: "Tickets", soon: true, show: (u) => hasPermission(u, "admin.settings") },
  { href: "/settings", label: "Settings", show: (u) => hasPermission(u, "admin.settings") },
  { href: "/platform", label: "Platform (owner)", show: isPlatformAdmin },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const shown = await Promise.all(NAV.map((item) => item.show(user)));
  // Company admins are told in good time that the trial or paid period is ending.
  const sub = subscriptionState(user.tenant, isPlatformAdmin(user));
  const what = sub.state === "TRIAL" ? "free trial" : "subscription";
  const notice = !hasPermission(user, "admin.settings") ? null
    : sub.state === "EXPIRED" ? `Your trial or subscription period has ended.${sub.endsAt ? ` Your account will be locked on ${formatDate(lockDate(sub.endsAt))}.` : ""} Please contact us to continue.`
    : sub.daysLeft !== null && sub.daysLeft <= 7 ? `Your ${what} ends ${sub.daysLeft === 0 ? "today" : `in ${sub.daysLeft} day${sub.daysLeft === 1 ? "" : "s"}`}. Please contact us to continue.`
    : null;
  return (
    <div className="min-h-screen bg-slate-50 md:flex">
      <aside className="border-b border-slate-200 bg-white md:w-60 md:shrink-0 md:border-b-0 md:border-r">
        <div className="px-5 py-4">
          <p className="text-sm font-semibold text-blue-700">Procurement</p>
          <p className="truncate text-xs text-slate-500">{user.tenant.name}</p>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col">
          {NAV.filter((_, i) => shown[i]).map((item) =>
            item.soon ? (
              <span key={item.label} className="cursor-default whitespace-nowrap rounded-md px-3 py-2 text-sm text-slate-400">
                {item.label}<span className="ml-2 text-xs">soon</span>
              </span>
            ) : (
              <Link key={item.label} href={item.href} className="whitespace-nowrap rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">{item.label}</Link>
            ),
          )}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-end gap-4 border-b border-slate-200 bg-white px-6 py-3">
          <PageHelp buyer={canUseCatalog(user)} />
          <Link href="/account" className="text-right text-sm text-slate-700 hover:underline">{user.name}<span className="block text-xs text-slate-500">{[...new Set(user.memberships.map((m) => m.role.name))].join(", ")}</span></Link>
          <form action={logout}>
            <button className="text-sm font-medium text-blue-700 hover:underline">Sign out</button>
          </form>
        </header>
        {notice && <p role="status" className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-800">{notice}</p>}
        <main className="p-6">{children}</main>
      </div>
    </div>
  );
}
