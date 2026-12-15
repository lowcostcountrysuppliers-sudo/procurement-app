import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AuthCard } from "../ui";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/dashboard");
  return (
    <AuthCard title="Sign in" subtitle="Welcome back.">
      <LoginForm />
      <p className="mt-6 text-sm text-slate-600">
        New here? <Link href="/signup" className="font-medium text-blue-700 hover:underline">Start your free month</Link>
      </p>
    </AuthCard>
  );
}
