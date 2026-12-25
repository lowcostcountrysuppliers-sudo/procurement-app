import { canViewContracts } from "@/lib/contracts";
import { cookies } from "next/headers";
import Link from "next/link";
import { canOpenSuppliers, requireUser, hasPermission } from "@/lib/auth";
import { logout } from "../(auth)/actions";

import { isPlatformAdmin } from "@/lib/platform";
import { lockDate, subscriptionState } from "@/lib/subscription";
import { canViewPOs, formatDate } from "@/lib/po";
import { canViewEvaluations } from "@/lib/evaluations";
import { canShop, canUseCatalog } from "@/lib/catalog";
import { PageHelp } from "@/components/page-help";
import { SideMenu, type MenuItem } from "@/components/side-menu";
import { canViewSpend } from "@/lib/spend";
import { canViewSavings } from "@/lib/savings";
import { expensesOn, isSomeonesManager } from "@/lib/expenses";
import { canReceive } from "@/lib/receipts";
import { canSeeInvoices } from "@/lib/invoices";
import { canUseTickets } from "@/lib/tickets";
import type { CurrentUser } from "@/lib/auth";

// Each menu item is shown only to users whose role allows it. Modules not built yet are shown (greyed) to admins only.
const NAV: (MenuItem & { show: (u: CurrentUser) => boolean | Promise<boolean> })[] = [
  { group: "", icon: "dashboard", href: "/dashboard", label: "Dashboard", show: () => true },
  { group: "", icon: "approvals", href: "/approvals", label: "Approvals", show: (u) => hasPermission(u, "approval.decide") || hasPermission(u, "finance.export") || isSomeonesManager(u) },
  { group: "Buying", icon: "catalog", href: "/catalog", label: "Catalog", show: canShop },
  { group: "Buying", icon: "orders", href: "/purchase-orders", label: "Purchase orders", show: canViewPOs },
  { group: "Buying", icon: "receipt", href: "/goods-receipt", label: "Goods receipt", show: canReceive },
  { group: "Suppliers", icon: "suppliers", href: "/suppliers", label: "Supplier Master", show: canOpenSuppliers },
  { group: "Suppliers", icon: "contracts", href: "/contracts", label: "Contracts", show: canViewContracts },
  { group: "Suppliers", icon: "evaluation", href: "/evaluations", label: "Vendor evaluation", show: canViewEvaluations },
  { group: "Money", icon: "invoices", href: "/invoices", label: "Invoices", show: canSeeInvoices },
  { group: "Money", icon: "expenses", href: "/expenses", label: "Expenses", show: expensesOn },
  { group: "Money", icon: "spend", href: "/spend", label: "Spend analysis", show: (u) => canViewSpend(u) || canViewSavings(u) },
  { group: "Company", icon: "tickets", href: "/tickets", label: "Tickets", show: canUseTickets },
  { group: "Company", icon: "settings", href: "/settings", label: "Settings", show: (u) => hasPermission(u, "admin.settings") },
  { group: "Company", icon: "platform", href: "/platform", label: "Platform (owner)", show: isPlatformAdmin },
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
      <SideMenu items={NAV.flatMap(({ group, icon, href, label, soon }, i) => (shown[i] ? [{ group, icon, href, label, soon }] : []))} company={user.tenant.name} startNarrow={(await cookies()).get("menu")?.value === "narrow"} />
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
