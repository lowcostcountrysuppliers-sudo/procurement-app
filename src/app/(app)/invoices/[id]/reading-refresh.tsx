"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Looks for the result while the server reads the invoice.
export function ReadingRefresh() {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => router.refresh(), 2500); return () => clearInterval(t); }, [router]);
  return null;
}
