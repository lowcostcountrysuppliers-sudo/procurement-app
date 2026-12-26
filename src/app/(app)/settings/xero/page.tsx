import Link from "next/link";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { requireUser } from "@/lib/auth";
import { adminCompanies, booksOn } from "@/lib/books-access";
import { db } from "@/lib/db";
import { connected, listsOf, xeroReady } from "@/lib/xero";
import { accountFor, rateKeys, taxFor } from "@/lib/xero-sync";
import { SettingsHeader } from "../ui";
import { taxName, taxWord } from "@/lib/tax";
import { xeroSettings } from "./actions";

const card = "rounded-xl border border-slate-200 bg-white p-5", field = "block w-full min-w-48 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const save = "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800", quiet = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50";
const BAD: Record<string, string> = {
  failed: "The connection to Xero did not work. Please try again.", cancelled: "The connection was cancelled. Nothing changed.",
  taken: "This Xero organisation is already connected with another company in this app.", other: "QuickBooks is connected. A company uses one accounting program at a time, so no invoice is booked twice. Disconnect QuickBooks first.", full: "Xero cannot be connected right now, because all places are used. Please contact us.",
};

export default async function XeroPage({ searchParams }: { searchParams: Promise<{ company?: string; xero?: string; error?: string; saved?: string; msg?: string }> }) {
  const user = await requireUser();
  if (!booksOn(user, "xero")) redirect("/dashboard");
  const sp = await searchParams, companies = adminCompanies(user), company = companies.find((c) => c.id === sp.company) ?? companies[0];
  if (!company) redirect("/settings");
  const tax = taxWord(company.countryCode), link = await db.xeroLink.findUnique({ where: { companyId: company.id } }), on = connected(link), lists = on ? listsOf(link) : {};
  const [gls, keys, failed, cards] = on ? await Promise.all([db.glAccount.findMany({ where: { companyId: company.id, isActive: true }, orderBy: { code: "asc" } }), rateKeys(company.id), db.invoice.count({ where: { companyId: company.id, booksError: { not: null } } }), db.expenseSettings.count({ where: { companyId: company.id, booksFrom: { not: null }, booksCards: true } })]) : [[], [], 0, 0];
  const good = sp.xero === "connected" ? `Connected to ${link?.orgName}. Please check the accounts and the ${tax} below.` : sp.xero === "disconnected" ? "Disconnected. Nothing is sent any more. Your choices are kept." : sp.msg;
  const hidden = <input type="hidden" name="companyId" value={company.id} />;
  const tick = (name: string, text: string, note: string, checked: boolean) => <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 h-4 w-4" /><span>{text}<span className="block text-slate-500">{note}</span></span></label>;
  const radio = (value: string, text: string, note: string, checked: boolean) => <label className="flex items-start gap-2 text-sm text-slate-800"><input type="radio" name="status" value={value} defaultChecked={checked} className="mt-0.5 h-4 w-4" /><span>{text}<span className="block text-slate-500">{note}</span></span></label>;
  const badge = (text: string, tone: string) => <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{text}</span>;
  const row = (key: string, left: string, control: React.ReactNode, mark: React.ReactNode) => <tr key={key}><td className="py-2.5 pr-4 text-slate-900">{left}</td><td className="py-2.5 pr-4">{control}</td><td className="py-2.5">{mark}</td></tr>;
  const GREEN = "bg-green-50 text-green-700", GREY = "bg-slate-100 text-slate-700", AMBER = "bg-amber-50 text-amber-800";
  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="Xero" intro="Checked invoices go to your accounts by themselves. Nobody types them twice." error={sp.error ?? BAD[sp.xero ?? ""]} saved={sp.saved} />
      {good && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{good}</p>}
      {companies.length > 1 && <nav className="flex flex-wrap gap-2">{companies.map((c) => <Link key={c.id} href={`/settings/xero?company=${c.id}`} aria-current={c.id === company.id ? "page" : undefined} className={`${quiet} ${c.id === company.id ? "border-blue-700 font-medium text-blue-700" : ""}`}>{c.name}</Link>)}</nav>}

      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 font-semibold text-slate-900">Connection</h2>
          {on && <>{link.brokenAt ? badge("Connect again", "bg-red-50 text-red-700") : badge(`Connected: ${link.orgName}`, GREEN)}<form action={xeroSettings}>{hidden}<SubmitButton name="op" value="disconnect" className="text-sm font-medium text-blue-700 hover:underline">Disconnect</SubmitButton></form></>}
        </div>
        <p className="text-sm text-slate-600">The app can add bills, credit notes and suppliers in Xero and see if a bill is paid. It can never pay anything, and it never sends the bank account of a supplier.</p>
        {on && link.brokenAt && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">Xero no longer accepts the connection. Connect again, and waiting invoices are sent.</p>}
        {!xeroReady() ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Xero is not set up on this server yet.</p>
          : (!on || link.brokenAt) && <><a href={`/auth/xero?company=${company.id}`} className={`${save} inline-block`}>Connect Xero</a>{!on && <p className="text-sm text-slate-500">Sign in to Xero and choose the organisation of {company.name}. You need the right to connect apps there. Only invoices that are ready from now on are sent by themselves.</p>}</>}
        {on && !link.brokenAt && !link.cardRights && cards > 0 && xeroReady() && <div className="space-y-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800"><p>Finance wants to send company card payments to Xero. Xero asks for your permission once more.</p><a href={`/auth/xero?company=${company.id}`} className={`${save} inline-block`}>Connect again</a></div>}
      </section>

      {on && <form key={`${JSON.stringify([link.accounts, link.taxes, link.defaultAccount, link.sendOn, link.asDraft, link.readPaid])}${link.listsAt?.getTime()}${gls.length}`} action={xeroSettings} className="space-y-5">
        {hidden}
        {failed > 0 && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{failed} invoice{failed === 1 ? " was" : "s were"} not sent. The reason is shown under Invoices. When something is missing below, choose it and save: the app tries again.</p>}
        <section className={`${card} space-y-4`}>
          <h2 className="font-semibold text-slate-900">What to send</h2>
          {tick("sendOn", "Send an invoice to Xero when it is ready to pay", `With the lines, the ${tax}, the day to pay by, the order number and the file. Credit notes too.`, link.sendOn)}
          <fieldset className="space-y-2"><legend className="text-sm font-medium text-slate-900">How it arrives in Xero</legend>{radio("draft", "As a draft", "Your accountant looks at it once more in Xero.", link.asDraft)}{radio("ready", "Ready to be paid", "It was already checked and approved here.", !link.asDraft)}</fieldset>
          <div className="border-t border-slate-200 pt-4">{tick("readPaid", "When a bill is paid in Xero, mark it as paid here", "The app looks every hour.", link.readPaid)}</div>
        </section>

        <section className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 font-semibold text-slate-900">Your accounts and {tax} in Xero</h2><SubmitButton name="op" value="read" className={quiet}>Read again</SubmitButton><SubmitButton name="op" value="copy" title="Adds the cost accounts of Xero to your GL accounts here" className={quiet}>Copy the accounts from Xero</SubmitButton></div>
          <p className="text-sm text-slate-600">The app fills in what has the same code or the same rate. Please check the {tax} once with your accountant.</p>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500"><tr>{["In this app", "In Xero", ""].map((h) => <th key={h} className="border-b border-slate-200 pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {keys.map((k) => { const t = taxFor(link, k), own = (link.taxes as Record<string, string>)[k]; return row(k, k === "RC" ? "VAT, reverse charge" : `${taxName(company.countryCode)} ${k}%`, <select name={`tax_${k}`} defaultValue={t?.type ?? ""} aria-label={k === "RC" ? "Reverse charge" : `VAT ${k}%`} className={field}><option value="">Choose</option>{lists.taxes?.map((x) => <option key={x.type} value={x.type}>{x.name}{!x.name.includes("%") && ` (${x.rate}%)`}</option>)}</select>, !t ? badge("Missing", AMBER) : own ? badge("Chosen", GREY) : badge("Same rate", GREEN)); })}
              {row("spare", "Lines without a GL account", <select name="defaultAccount" defaultValue={link.defaultAccount ?? ""} aria-label="Lines without a GL account" className={field}><option value="">Choose</option>{lists.accounts?.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select>, link.defaultAccount ? badge("Chosen", GREY) : badge("Missing", AMBER))}
              {gls.map((g) => { const a = accountFor(link, g), own = (link.accounts as Record<string, string>)[g.id]; return row(g.id, `GL account ${g.code} ${g.name}`, <select name={`gl_${g.id}`} defaultValue={a?.code ?? ""} aria-label={`GL account ${g.code}`} className={field}><option value="">Choose</option>{lists.accounts?.map((x) => <option key={x.code} value={x.code}>{x.code} {x.name}</option>)}</select>, !a ? badge("Missing", AMBER) : own ? badge("Chosen", GREY) : badge("Same code", GREEN)); })}
            </tbody>
          </table></div>
        </section>
        <SubmitButton name="op" value="save" className={save}>Save</SubmitButton>
      </form>}
    </div>
  );
}
