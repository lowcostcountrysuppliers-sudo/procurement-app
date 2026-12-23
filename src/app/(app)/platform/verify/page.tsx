import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { requirePlatformOwner } from "@/lib/platform";
import { sendPlatformCode, verifyPlatformCode } from "../actions";

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string }> }) {
  const { user, session } = await requirePlatformOwner();
  if (session.platformUntil && session.platformUntil > new Date()) redirect("/platform");
  const { sent, error } = await searchParams;
  return (
    <div className="max-w-md space-y-4">
      <h1 className="text-2xl font-semibold text-slate-900">Platform panel</h1>
      <p className="text-sm text-slate-600">This area shows all your customers, so it needs one more check. We email a 6-digit code to {user.email}. It opens the panel for 12 hours.</p>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {sent && (
        <form action={verifyPlatformCode} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
          <label className="block">Code from the email
            <input name="code" required inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10} className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-lg tracking-widest" />
          </label>
          <SubmitButton className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">Open the panel</SubmitButton>
        </form>
      )}
      <form action={sendPlatformCode}>
        <SubmitButton className={sent ? "text-sm text-blue-700 hover:underline" : "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"}>{sent ? "Send a new code" : "Email me the code"}</SubmitButton>
      </form>
    </div>
  );
}
