import { redirect } from "next/navigation";
import { requireUser, hasPermission } from "@/lib/auth";
import { SubmitButton } from "@/components/submit-button";
import { saveCatalogSettings } from "../actions";
import { SettingsHeader, cell, saveBtn } from "../ui";

export default async function CatalogSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "admin.settings")) redirect("/dashboard");
  const { error, saved } = await searchParams, pct = Number(user.tenant.catalogChangePct);
  return (
    <div className="max-w-3xl space-y-5">
      <SettingsHeader title="Catalog" intro="Buyers upload the price lists of your suppliers. Before they save, the app shows every price change." error={error} saved={saved} />
      <form action={saveCatalogSettings} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-900">Large price changes</h2>
        <p className="text-slate-600">Changes of this size or more, up or down, are marked and shown first.</p>
        <span className="flex items-center gap-2"><input key={pct} name="pct" type="number" min="0.1" max="100" step="0.1" required defaultValue={pct} aria-label="Large price change in percent" className={`${cell} w-24`} /> %</span>
        <SubmitButton className={saveBtn}>Save</SubmitButton>
      </form>
    </div>
  );
}
