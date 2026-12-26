import Link from "next/link";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { hasPermission, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { microsoftReady } from "@/lib/microsoft";
import { moduleOn } from "@/lib/modules";
import { TEAMS_EVENTS } from "@/lib/teams-events";
import { SettingsHeader } from "../ui";
import { disconnect, saveChannel, saveSignIn } from "./actions";

const card = "rounded-xl border border-slate-200 bg-white p-5", field = "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal", label = "block text-sm font-medium text-slate-700";
const save = "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800", quiet = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50";
const MS: Record<string, string> = { failed: "The connection to Microsoft did not work. Please try again.", cancelled: "The connection was cancelled. Nothing changed." };

export default async function MicrosoftPage({ searchParams }: { searchParams: Promise<{ ms?: string; edit?: string; add?: string; error?: string; saved?: string; tested?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings") || !moduleOn(user.tenant, "microsoft")) redirect("/dashboard");
  const sp = await searchParams, t = user.tenant, ready = microsoftReady();
  const companies = [...new Map(user.memberships.map((m) => [m.companyId, m.company])).values()];
  const channels = await db.teamsChannel.findMany({ where: { companyId: { in: companies.map((c) => c.id) } }, orderBy: { createdAt: "asc" }, include: { company: { select: { name: true } } } });
  const events = TEAMS_EVENTS.filter((e) => e.module.some((m) => moduleOn(t, m)));
  const edit = channels.find((c) => c.id === sp.edit), open = !!edit || !!sp.add;
  const good = sp.ms === "connected" ? `Connected to ${t.msDomain ?? "Microsoft 365"}. Your colleagues can now sign in with Microsoft.` : sp.ms === "disconnected" ? "Disconnected. Everybody signs in with their password again." : sp.tested ? `Test sent. Look in the channel "${sp.tested}" in Teams.` : null;
  const tick = (name: string, text: string, on: boolean, value?: string) => <label key={value ?? name} className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" name={name} value={value} defaultChecked={on} className="mt-0.5 h-4 w-4" />{text}</label>;
  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="Microsoft 365" intro="Your colleagues sign in with their work account and see notices in Teams." error={sp.error ?? MS[sp.ms ?? ""]} saved={sp.saved} />
      {good && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{good}</p>}

      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 font-semibold text-slate-900">Sign in with Microsoft</h2>
          {t.msTenantId && <><span className="rounded-full bg-green-50 px-3 py-0.5 text-xs font-medium text-green-700">Connected{t.msDomain && `: ${t.msDomain}`}</span><form action={disconnect}><SubmitButton className="text-sm font-medium text-blue-700 hover:underline">Disconnect</SubmitButton></form></>}
        </div>
        <p className="text-sm text-slate-600">Only people you added under <Link href="/settings/users" className="text-blue-700 hover:underline">Users</Link> can come in, with the same email address. When somebody leaves, untick Active there, and they are signed out at once.</p>
        {!t.msTenantId
          ? ready
            ? <><a href="/auth/microsoft?mode=connect" className={`${save} inline-block`}>Connect Microsoft 365</a><p className="text-sm text-slate-500">Sign in with your own work account. The app only reads your name and email address, no emails and no files. If Microsoft asks for an administrator, your IT colleague has to agree once.</p></>
            : <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Microsoft sign-in is not set up on this server yet. Messages in Teams work without it.</p>
          : <form key={`${t.msSignIn}${t.msPasswordsOff}`} action={saveSignIn} className="space-y-3">
              {tick("msSignIn", "Colleagues can sign in with Microsoft", t.msSignIn)}
              {tick("msPasswordsOff", "Switch off passwords for everyone except company admins", t.msPasswordsOff)}
              <SubmitButton className={save}>Save</SubmitButton>
            </form>}
      </section>

      <section className={`${card} space-y-4`}>
        <div className="flex items-center gap-3"><h2 className="flex-1 font-semibold text-slate-900">Messages in Teams</h2>{!open && <Link href={`/settings/microsoft?add=1`} className="text-sm font-medium text-blue-700 hover:underline">+ Add a channel</Link>}</div>
        <p className="text-sm text-slate-600">Everyone in the channel can read the messages. Private tickets are never sent, and contract names are left out.</p>
        {channels.length > 0 && <ul className="divide-y divide-slate-100">{channels.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start gap-3 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-slate-900">{c.name}{companies.length > 1 && <span className="font-normal text-slate-500"> · {c.company.name}</span>}</p>
              <p className="text-slate-500">{events.filter((e) => c.events.includes(e.key)).map((e) => e.text).join(" · ")}{c.showAmounts && " · With amounts"}</p>
              {c.failedAt && <p className="mt-1 text-red-700">The message of {formatDate(c.failedAt)} did not arrive. Send a test, or copy the link again from Teams.</p>}
            </div>
            <form action={saveChannel}><input type="hidden" name="id" value={c.id} /><SubmitButton name="op" value="test" className={quiet}>Send a test</SubmitButton></form>
            <Link href={`/settings/microsoft?edit=${c.id}`} className={quiet}>Change</Link>
          </li>
        ))}</ul>}
        {!channels.length && !open && <p className="text-sm text-slate-500">No channel yet.</p>}
        {open && (
          <form key={edit?.id ?? "new"} action={saveChannel} className="space-y-4 rounded-lg border border-blue-300 p-4">
            {edit && <input type="hidden" name="id" value={edit.id} />}
            {!edit && <ol className="list-decimal space-y-1 rounded-md bg-slate-50 py-3 pl-8 pr-3 text-sm text-slate-700"><li>In Teams, open Workflows and search for &quot;webhook&quot;.</li><li>Choose the template that posts to a channel, and choose your team and channel.</li><li>Save it, copy the link and paste it here.</li></ol>}
            {!edit && (companies.length > 1 ? <label className={label}>Company<select name="companyId" className={field}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label> : <input type="hidden" name="companyId" value={companies[0]?.id} />)}
            <div className="grid gap-4 sm:grid-cols-3">
              <label className={label}>Name<input name="name" required minLength={2} maxLength={60} defaultValue={edit?.name} placeholder="Purchasing" className={field} /></label>
              <label className={`${label} sm:col-span-2`}>Link from Teams<input name="url" type="url" required={!edit} autoComplete="off" placeholder={edit ? "Saved. Leave empty to keep it" : "https://…"} className={field} /></label>
            </div>
            <fieldset><legend className={label}>What to send to this channel</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{events.map((e) => tick("events", e.text, edit ? edit.events.includes(e.key) : e.on, e.key))}</div></fieldset>
            {tick("showAmounts", "Show amounts in the messages", edit?.showAmounts ?? false)}
            <div className="flex flex-wrap items-center gap-3"><SubmitButton name="op" value="save" className={save}>Save</SubmitButton><Link href="/settings/microsoft" className="text-sm font-medium text-slate-700 hover:underline">Cancel</Link>{edit && <SubmitButton name="op" value="remove" className="ml-auto text-sm font-medium text-red-700 hover:underline">Remove this channel</SubmitButton>}</div>
          </form>
        )}
      </section>
    </div>
  );
}
