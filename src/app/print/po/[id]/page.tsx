import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canOpenPO } from "@/lib/po";
import { PoDocument, loadPoDocument } from "@/components/po-document";
import { PrintButton } from "../print-button";

export default async function PrintPoPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const doc = (await canOpenPO(user, id)) ? await loadPoDocument({ id, tenantId: user.tenantId }) : null;
  if (!doc || !user.memberships.some((m) => m.companyId === doc.po.companyId)) notFound();
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-end print:hidden"><PrintButton /></div>
      <div className="shadow print:shadow-none"><PoDocument doc={doc} /></div>
    </div>
  );
}
