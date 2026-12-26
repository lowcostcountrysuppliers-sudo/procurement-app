import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/email";
import { invitationStatus, INVITE_VALID_DAYS, TRIAL_LENGTHS } from "@/lib/invitations";
import { moduleOn, SWITCHES } from "@/lib/modules";
import { requirePlatformAdmin } from "@/lib/platform";
import { formatDate } from "@/lib/po";
import { CopyButton } from "../../purchase-orders/[id]/copy-button";
import { invitationAction } from "./actions";
import { InviteForm } from "./invite-form";

const STYLE: Record<string, string> = { "Signed up": "bg-green-50 text-green-700", Waiting: "bg-blue-50 text-blue-700", Expired: "bg-amber-50 text-amber-800", Cancelled: "bg-slate-100 text-slate-600" };
const btn = "rounded-md border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-50";

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ error?: string; msg?: string }> }) {
  await requirePlatformAdmin();
  const { error, msg } = await searchParams;
  const invitations = await db.customerInvitation.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  return (
    <div className="max-w-5xl space-y-5">
      <Link href="/platform" className="text-sm text-blue-700 hover:underline">← All customers</Link>
      <h1 className="text-2xl font-semibold text-slate-900">Invite a customer</h1>
      <p className="text-sm text-slate-600">We email them a link to create their company. The free trial starts on the day they sign up. The link works for {INVITE_VALID_DAYS} days.</p>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {msg && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{msg}</p>}
      <InviteForm key={invitations[0]?.id ?? "first"} lengths={TRIAL_LENGTHS} />

      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <h2 className="px-4 py-4 font-semibold text-slate-900">Invitations</h2>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{["Company", "Trial", "Modules", "Status", "Invited", ""].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {invitations.map((i) => {
              const status = invitationStatus(i);
              return (
                <tr key={i.id}>
                  <td className="px-4 py-3">{i.tenantId ? <Link href={`/platform/${i.tenantId}`} className="font-medium text-blue-700 hover:underline">{i.companyName}</Link> : <span className="font-medium text-slate-900">{i.companyName}</span>}<span className="block text-xs text-slate-500">{i.email}</span></td>
                  <td className="whitespace-nowrap px-4 py-3">{i.trialDays} days</td>
                  <td className="px-4 py-3">{SWITCHES.filter((m) => moduleOn(i, m.key)).map((m) => m.name).join(", ")}</td>
                  <td className="px-4 py-3"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STYLE[status]}`}>{status}</span></td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDate(i.createdAt)}</td>
                  <td className="px-4 py-3">
                    {(status === "Waiting" || status === "Expired") && (
                      <form action={invitationAction} className="flex justify-end gap-2">
                        <input type="hidden" name="id" value={i.id} />
                        {status === "Waiting" && <CopyButton text={`${APP_URL}/signup?invite=${i.token}`} />}
                        <SubmitButton name="op" value="resend" className={btn}>Send again</SubmitButton>
                        <SubmitButton name="op" value="cancel" className={btn}>Cancel</SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!invitations.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No invitations yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
