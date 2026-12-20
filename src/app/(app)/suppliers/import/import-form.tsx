"use client";

import Link from "next/link";
import { useActionState } from "react";
import { importSuppliers, type ImportState } from "../actions";

export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importSuppliers, {});
  return (
    <form action={action} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <input type="file" name="file" accept=".csv,text/csv" required className="block text-sm file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-50" />
      <button disabled={pending} className="rounded-md bg-blue-700 px-5 py-2 font-medium text-white hover:bg-blue-800 disabled:opacity-60">
        {pending ? "Checking file…" : "Upload and import"}
      </button>
      {state.created != null && (
        <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
          {state.created} supplier{state.created === 1 ? "" : "s"} imported. <Link href="/suppliers" className="font-medium underline">See the list</Link>
        </p>
      )}
      {state.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {!!state.errors?.length && (
        <ul className="max-h-72 overflow-y-auto text-sm text-red-700">
          {state.errors.map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}
        </ul>
      )}
    </form>
  );
}
