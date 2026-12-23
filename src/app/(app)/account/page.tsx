import { requireUser } from "@/lib/auth";
import { changeName, changePassword } from "./actions";

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; named?: string }> }) {
  const user = await requireUser();
  const { error, saved, named } = await searchParams;
  const ic = "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="max-w-md space-y-4">
      <h1 className="text-2xl font-semibold text-slate-900">My account</h1>
      <p className="text-sm text-slate-600">{user.name} · {user.email}</p>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {saved && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Password changed.</p>}
      {named && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Name saved.</p>}
      <form action={changeName} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">Your name</h2>
        <label className="block">Full name (shown on POs, contracts and emails)<input name="name" defaultValue={user.name} required minLength={2} maxLength={100} className={ic} /></label>
        <button className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Save name</button>
      </form>
      <form action={changePassword} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">Change password</h2>
        <label className="block">Current password<input type="password" name="current" required autoComplete="current-password" className={ic} /></label>
        <label className="block">New password (at least 10 characters)<input type="password" name="next" required minLength={10} autoComplete="new-password" className={ic} /></label>
        <button className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Change password</button>
      </form>
    </div>
  );
}
