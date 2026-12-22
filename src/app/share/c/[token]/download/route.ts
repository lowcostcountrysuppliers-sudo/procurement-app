import { db } from "@/lib/db";
import { versionDownload } from "@/lib/contract-versions";

// Public: the latest version of a shared contract, for whoever holds the secret link.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const share = token.length > 20 ? await db.contractShare.findUnique({ where: { token }, include: { contract: { select: { id: true, number: true, name: true } } } }) : null;
  if (!share || share.revokedAt) return new Response("This link is no longer active.", { status: 404 });
  const v = await db.contractVersion.findFirst({ where: { contractId: share.contract.id }, orderBy: { versionNo: "desc" } });
  if (!v) return new Response("No document yet.", { status: 404 });
  return versionDownload(v, share.contract, share.mode);
}
