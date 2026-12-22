import { db } from "@/lib/db";
import { versionDownload } from "@/lib/contract-versions";

// Public: the version to sign, as PDF, for the holder of a signing link.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const s = token.length > 20 ? await db.contractSigner.findUnique({ where: { token }, include: { contract: { select: { id: true, number: true, name: true } } } }) : null;
  if (!s || (s.declinedAt && !s.signedAt)) return new Response("Not found", { status: 404 });
  const v = await db.contractVersion.findFirst({ where: { contractId: s.contractId, versionNo: s.versionNo } });
  if (!v) return new Response("Not found", { status: 404 });
  return versionDownload(v, s.contract, "pdf");
}
