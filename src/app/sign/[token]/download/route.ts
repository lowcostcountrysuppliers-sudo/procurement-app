import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";

// Public: the signed PDF, for signers once everyone has signed.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const s = token.length > 20 ? await db.contractSigner.findUnique({ where: { token } }) : null;
  if (!s?.signedAt) return new Response("Not found", { status: 404 });
  const v = await db.contractVersion.findFirst({ where: { contractId: s.contractId, source: "signed", createdAt: { gte: s.signedAt } }, orderBy: { versionNo: "desc" } });
  if (!v?.data || !v.fileName) return new Response("Not signed by everyone yet.", { status: 404 });
  return fileResponse({ data: v.data, mime: "application/pdf", fileName: v.fileName });
}
