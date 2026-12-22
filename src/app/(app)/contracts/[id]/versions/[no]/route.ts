import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canViewContracts } from "@/lib/contracts";
import { versionDownload } from "@/lib/contract-versions";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; no: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canViewContracts(user)) return new Response("Not found", { status: 404 });
  const { id, no } = await params;
  const v = await db.contractVersion.findFirst({ where: { versionNo: Number(no) || 0, contract: { id, tenantId: user.tenantId } }, include: { contract: { select: { number: true, name: true } } } });
  if (!v) return new Response("Not found", { status: 404 });
  return versionDownload(v, v.contract, new URL(req.url).searchParams.get("as") === "pdf" ? "pdf" : "edit");
}
