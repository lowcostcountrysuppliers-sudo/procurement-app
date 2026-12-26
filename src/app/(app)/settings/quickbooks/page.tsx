import Link from "next/link";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { requireUser } from "@/lib/auth";
import { adminCompanies, booksOn } from "@/lib/books-access";
import { db } from "@/lib/db";
import { qbConnected, qbListsOf, quickbooksReady, quickbooksTestMode } from "@/lib/quickbooks";
import { qbAccountFor } from "@/lib/quickbooks-sync";
import { SettingsHeader } from "../ui";
import { quickbooksSettings } from "./actions";

const card = "rounded-xl border border-slate-200 bg-white p-5", field = "block w-full min-w-48 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const save = "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800", quiet = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50", yellow = "rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800";
const BAD: Record<string, string> = {
  failed: "The connection to QuickBooks did not work. Please try again.", cancelled: "The connection was cancelled. Nothing changed.", taken: "This QuickBooks company is already connected with another company in this app.",
  country: "This is not a QuickBooks company in the USA. The app cannot send VAT to QuickBooks yet, so only companies in the USA can connect.", other: "Xero is connected. A company uses one accounting program at a time, so no invoice is booked twice. Disconnect Xero first.",
};
const GREEN = "bg-green-50 text-green-700", GREY = "bg-slate-100 text-slate-700", AMBER = "bg-amber-50 text-amber-800";

export default async function QuickbooksPage({ searchParams }: { searchParams: Promise<{ company?: string; qb?: string; error?: string; saved?: string; msg?: string }> }) {
  const user = await requireUser();
  if (!booksOn(user, "quickbooks")) redirect("/dashboard");
  const sp = await searchParams, companies = adminCompanies(user), company = companies.find((c) => c.id === sp.company) ?? companies[0];
  if (!company) redirect("/settings");
  const link = await db.quickbooksLink.findUnique({ where: { companyId: company.id } }), on = qbConnected(link), accounts = on ? qbListsOf(link).accounts ?? [] : [];
  const [gls, failed] = on ? await Promise.all([db.glAccount.findMany({ where: { companyId: company.id, isActive: true }, orderBy: { code: "asc" } }), db.invoice.count({ where: { companyId: company.id, booksError: { not: null } } })]) : [[], 0];
  const good = sp.qb === "connected" ? `Connected to ${link?.orgName}. Please check the sales tax and the accounts below.` : sp.qb === "disconnected" ? "Disconnected. Nothing is sent any more. Your choices are kept." : sp.msg;
  const hidden = <input type="hidden" name="companyId" value={company.id} />;
  const box = (type: "checkbox" | "radio", name: string, value: string | undefined, checked: boolean, text: string, note: string) => <label className="flex items-start gap-2 text-sm text-slate-800"><input type={type} name={name} value={value} defaultChecked={checked} className="mt-0.5 h-4 w-4" /><span>{text}<span className="block text-slate-500">{note}</span></span></label>;
  const badge = (text: string, tone: string) => <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{text}</span>;
  const choose = (name: string, value: string | null | undefined, label: string) => <select name={name} defaultValue={value ?? ""} aria-label={label} className={field}><option value="">Choose</option>{accounts.map((a) => <option key={a.id} value={a.id}>{[a.number, a.name].filter(Boolean).join(" ")}</option>)}</select>;
  const row = (key: string, left: string, control: React.ReactNode, mark: React.ReactNode) => <tr key={key}><td className="py-2.5 pr-4 text-slate-900">{left}</td><td className="py-2.5 pr-4">{control}</td><td className="py-2.5">{mark}</td></tr>;
  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="QuickBooks" intro="Checked invoices go to your accounts by themselves. Nobody types them twice. For QuickBooks Online companies in the USA." error={sp.error ?? BAD[sp.qb ?? ""]} saved={sp.saved} />
      {good && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{good}</p>}
      {companies.length > 1 && <nav className="flex flex-wrap gap-2">{companies.map((c) => <Link key={c.id} href={`/settings/quickbooks?company=${c.id}`} aria-current={c.id === company.id ? "page" : undefined} className={`${quiet} ${c.id === company.id ? "border-blue-700 font-medium text-blue-700" : ""}`}>{c.name}</Link>)}</nav>}

      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 font-semibold text-slate-900">Connection</h2>
          {on && <>{link.brokenAt ? badge("Connect again", "bg-red-50 text-red-700") : badge(`Connected: ${link.orgName}`, GREEN)}<form action={quickbooksSettings}>{hidden}<SubmitButton name="op" value="disconnect" className="text-sm font-medium text-blue-700 hover:underline">Disconnect</SubmitButton></form></>}
        </div>
        <p className="text-sm text-slate-600">The app adds bills, vendor credits and suppliers in QuickBooks and sees if a bill is paid. It never pays anything, and it never sends the bank account of a supplier.</p>
        {quickbooksTestMode() && <p className={yellow}>Test mode: only the free test companies of Intuit can be connected.</p>}
        {on && link.brokenAt && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">QuickBooks no longer accepts the connection. Connect again, and waiting invoices are sent.</p>}
        {!quickbooksReady() ? <p className={yellow}>QuickBooks is not set up on this server yet.</p>
          : (!on || link.brokenAt) && <><a href={`/auth/quickbooks?company=${company.id}`} className={`${save} inline-block`}>Connect QuickBooks</a>{!on && <p className="text-sm text-slate-500">Sign in to QuickBooks and choose {company.name}. You need to be an administrator there. Only invoices that are ready from now on are sent by themselves.</p>}</>}
      </section>

      {on && <form key={`${JSON.stringify([link.accounts, link.defaultAccount, link.taxAccount, link.taxOwnLine, link.sendOn, link.readPaid])}${link.listsAt?.getTime()}${gls.length}`} action={quickbooksSettings} className="space-y-5">
        {hidden}
        {failed > 0 && <p className={yellow}>{failed} invoice{failed === 1 ? " was" : "s were"} not sent. The reason is shown under Invoices. When something is missing below, choose it and save: the app tries again.</p>}
        <section className={`${card} space-y-4`}>
          <h2 className="font-semibold text-slate-900">What to send</h2>
          {box("checkbox", "sendOn", undefined, link.sendOn, "Send an invoice to QuickBooks when it is ready to pay", "With the lines, the sales tax, the day to pay by, the order number and the file. Credit notes too.")}
          <p className={yellow}>QuickBooks has no draft for these bills. They arrive as open bills, already checked and approved here.</p>
          <div className="border-t border-slate-200 pt-4">{box("checkbox", "readPaid", undefined, link.readPaid, "When a bill is paid in QuickBooks, mark it as paid here", "The app looks every hour.")}</div>
        </section>

        <section className={`${card} space-y-4`}>
          <div><h2 className="font-semibold text-slate-900">Sales tax on your bills</h2><p className="text-sm text-slate-600">In the USA you normally cannot claim it back. Ask your accountant which way you use.</p></div>
          {box("radio", "tax", "cost", !link.taxOwnLine, "Add it to the cost of the lines", "Printer paper $100.00 and tax $8.25 become $108.25 on Office supplies.")}
          {box("radio", "tax", "own", link.taxOwnLine, "Show it as its own line", "The $8.25 goes to the account that you choose here.")}
          <div className="pl-6">{choose("taxAccount", link.taxAccount, "Account for the sales tax line")}</div>
        </section>

        <section className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 font-semibold text-slate-900">Your accounts in QuickBooks</h2><SubmitButton name="op" value="read" className={quiet}>Read again</SubmitButton><SubmitButton name="op" value="copy" title="Adds the cost accounts of QuickBooks to your GL accounts here" className={quiet}>Copy the accounts from QuickBooks</SubmitButton></div>
          <p className="text-sm text-slate-600">Set once. The app fills in what has the same number or the same name.</p>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500"><tr>{["In this app", "In QuickBooks", ""].map((h) => <th key={h} className="border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {row("spare", "Lines without a GL account", choose("defaultAccount", link.defaultAccount, "Lines without a GL account"), link.defaultAccount ? badge("Chosen", GREY) : badge("Missing", AMBER))}
              {gls.map((g) => { const a = qbAccountFor(link, g), own = (link.accounts as Record<string, string>)[g.id]; return row(g.id, `GL account ${g.code} ${g.name}`, choose(`gl_${g.id}`, a?.id, `GL account ${g.code}`), !a ? badge("Missing", AMBER) : own ? badge("Chosen", GREY) : badge(a.number === g.code ? "Same number" : "Same name", GREEN)); })}
            </tbody>
          </table></div>
        </section>
        <SubmitButton name="op" value="save" className={save}>Save</SubmitButton>
      </form>}
    </div>
  );
}
