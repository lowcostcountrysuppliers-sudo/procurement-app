import Link from "next/link";
import { findInvitation } from "@/lib/invitations";
import { MODULES, moduleOn } from "@/lib/modules";
import { AuthCard } from "../ui";
import { SignupForm } from "./signup-form";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const { invite } = await searchParams;
  const invitation = invite ? await findInvitation({ token: invite }) : null;
  const modules = invitation ? ["Supplier Master", ...MODULES.filter((m) => moduleOn(invitation, m.key)).map((m) => m.name)] : [];
  return (
    <AuthCard title={invitation ? "Start your free trial" : "Start your free month"} subtitle={invitation ? `${invitation.trialDays} days free, no card needed. Included: ${modules.join(", ")}.` : "No card needed. Set up your company in a minute."}>
      {invite && !invitation && <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">This invitation was already used or is no longer valid. If you signed up with it, please sign in. Otherwise you can start a free month here.</p>}
      <SignupForm invitation={invitation ? { token: invitation.token, email: invitation.email, companyName: invitation.companyName } : undefined} />
      <p className="mt-6 text-sm text-slate-600">
        Already have an account? <Link href="/login" className="font-medium text-blue-700 hover:underline">Sign in</Link>
      </p>
    </AuthCard>
  );
}
