import Link from "next/link";
import { AuthCard } from "../ui";
import { SignupForm } from "./signup-form";

export default function SignupPage() {
  return (
    <AuthCard title="Start your free month" subtitle="No card needed. Set up your company in a minute.">
      <SignupForm />
      <p className="mt-6 text-sm text-slate-600">
        Already have an account? <Link href="/login" className="font-medium text-blue-700 hover:underline">Sign in</Link>
      </p>
    </AuthCard>
  );
}
