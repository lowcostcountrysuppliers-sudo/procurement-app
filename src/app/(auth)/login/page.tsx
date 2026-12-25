import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { microsoftReady } from "@/lib/microsoft";
import { AuthCard } from "../ui";
import { LoginForm } from "./login-form";

const MS: Record<string, string> = {
  failed: "Signing in with Microsoft did not work. Please try again, or use your password.",
  cancelled: "Signing in with Microsoft was cancelled.",
  locked: "Your company's trial or subscription has ended, so the account is locked. Please contact us to continue. Your data is safe.",
  paused: "Your company's account is paused. Please contact us to reopen it. Your data is safe.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ ms?: string; who?: string }> }) {
  const { ms = "", who } = await searchParams;
  if (await getCurrentUser()) redirect("/dashboard");
  return (
    <AuthCard title="Sign in" subtitle="Welcome back.">
      {microsoftReady() && (
        <>
          <a href="/auth/microsoft" className="flex w-full items-center justify-center gap-3 rounded-md border border-slate-300 bg-white px-4 py-2 font-medium text-slate-900 hover:bg-slate-50">
            <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" /><path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" /></svg>
            Sign in with Microsoft
          </a>
          {ms === "unknown" && <p className="mt-3 text-sm text-red-700" role="alert">{who ? `${who.slice(0, 100)} cannot sign in this way yet.` : "This account cannot sign in this way yet."} Sign in with your password, or ask your company admin to add this email address under Settings, Users and to connect Microsoft 365.</p>}
          {MS[ms] && <p className="mt-3 text-sm text-red-700" role="alert">{MS[ms]}</p>}
          <p className="my-4 text-center text-sm text-slate-500">or with your password</p>
        </>
      )}
      <LoginForm />
      <p className="mt-6 text-sm text-slate-600">
        New here? <Link href="/signup" className="font-medium text-blue-700 hover:underline">Start your free month</Link>
      </p>
    </AuthCard>
  );
}
