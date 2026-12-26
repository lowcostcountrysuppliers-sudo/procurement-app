import { requireUser } from "@/lib/auth";
import { microsoftReady, passwordsOff } from "@/lib/microsoft";
import { moduleOn } from "@/lib/modules";
import { changeName, changePassword } from "./actions";

const MS: Record<string, string> = {
  failed: "The connection to Microsoft did not work. Please try again.", cancelled: "The connection was cancelled. Nothing changed.",
  other: "This Microsoft account does not belong to your company.", taken: "This Microsoft account is already used by a colleague.",
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; named?: string; ms?: string }> }) {
  const user = await requireUser();
  const { error, saved, named, ms = "" } = await searchParams;
  const ic = "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="max-w-md space-y-4">
      <h1 className="text-2xl font-semibold text-slate-900">My account</h1>
      <p className="text-sm text-slate-600">{user.name} · {user.email}</p>
      {(error ?? MS[ms]) && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error ?? MS[ms]}</p>}
      {ms === "linked" && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Your Microsoft account is linked. You can sign in with it from now on.</p>}
      {saved && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Password changed.</p>}
      {named && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Name saved.</p>}
      <form action={changeName} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">Your name</h2>
        <label className="block">Full name (shown on POs, contracts and emails)<input name="name" defaultValue={user.name} required minLength={2} maxLength={100} className={ic} /></label>
        <button className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Save name</button>
      </form>
      {microsoftReady() && moduleOn(user.tenant, "microsoft") && user.tenant.msTenantId && user.tenant.msSignIn && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Microsoft account</h2>
          <p className="text-slate-600">{user.msObjectId ? "Linked. You can sign in with Microsoft." : "Not linked yet. It is linked by itself when your Microsoft email address is the same as here. If it is different, link it now."}</p>
          <a href="/auth/microsoft?mode=link" className="inline-block rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">{user.msObjectId ? "Link another account" : "Link my Microsoft account"}</a>
        </div>
      )}
      <form action={changePassword} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">Change password</h2>
        {passwordsOff(user.tenant) && <p className="text-slate-600">Your company signs in with Microsoft. Only company admins still use a password.</p>}
        <label className="block">Current password<input type="password" name="current" required autoComplete="current-password" className={ic} /></label>
        <label className="block">New password (at least 10 characters)<input type="password" name="next" required minLength={10} autoComplete="new-password" className={ic} /></label>
        <button className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Change password</button>
      </form>
    </div>
  );
}
