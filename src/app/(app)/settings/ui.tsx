import Link from "next/link";

export const cell = "rounded-md border border-slate-300 px-2 py-1.5 text-sm";
export const saveBtn = "rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800";

export function SettingsHeader({ title, intro, error, saved }: { title: string; intro: string; error?: string; saved?: string }) {
  return (
    <div className="space-y-3">
      <Link href="/settings" className="text-sm text-blue-700 hover:underline">← Settings</Link>
      <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
      <p className="text-sm text-slate-600">{intro}</p>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {saved && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">Saved {saved}.</p>}
    </div>
  );
}
