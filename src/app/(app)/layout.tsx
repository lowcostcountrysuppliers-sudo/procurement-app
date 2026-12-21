import Link from "next/link";
import { requireUser, hasPermission } from "@/lib/auth";
import { logout } from "../(auth)/actions";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/suppliers", label: "Supplier Master" },
  { href: "/purchase-orders", label: "Purchase orders" },
  { href: "/approvals", label: "Approvals" },
  { href: "#", label: "Contracts", soon: true },
  { href: "#", label: "Spend analysis", soon: true },
  { href: "#", label: "Tickets", soon: true },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="min-h-screen bg-slate-50 md:flex">
      <aside className="border-b border-slate-200 bg-white md:w-60 md:border-b-0 md:border-r">
        <div className="px-5 py-4">
          <p className="text-sm font-semibold text-blue-700">Procurement</p>
          <p className="truncate text-xs text-slate-500">{user.tenant.name}</p>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col">
          {[...NAV, ...(hasPermission(user, "admin.settings") ? [{ href: "/settings", label: "Settings" }] : [])].map((item) => (
            <Link
              key={item.label}
              href={item.href}
              className={`whitespace-nowrap rounded-md px-3 py-2 text-sm ${"soon" in item && item.soon ? "pointer-events-none text-slate-400" : "text-slate-700 hover:bg-slate-100"}`}
            >
              {item.label}
              {"soon" in item && item.soon && <span className="ml-2 text-xs">soon</span>}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="flex-1">
        <header className="flex items-center justify-end gap-4 border-b border-slate-200 bg-white px-6 py-3">
          <Link href="/account" className="text-sm text-slate-700 hover:underline">{user.name}</Link>
          <form action={logout}>
            <button className="text-sm font-medium text-blue-700 hover:underline">Sign out</button>
          </form>
        </header>
        <main className="p-6">{children}</main>
      </div>
    </div>
  );
}
