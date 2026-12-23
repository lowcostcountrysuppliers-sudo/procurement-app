import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canViewContracts, contractVisibleWhere } from "@/lib/contracts";
import type { Prisma } from "@/generated/prisma/client";
import { versionDownload } from "@/lib/contract-versions";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; no: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canViewContracts(user)) return new Response("Not found", { status: 404 });
  const { id, no } = await params;
  const v = await db.contractVersion.findFirst({ where: { versionNo: Number(no) || 0, contract: { id, tenantId: user.tenantId, AND: [(await contractVisibleWhere(user)) as Prisma.ContractWhereInput] } }, include: { contract: { select: { number: true, name: true } } } });
  if (!v) return new Response("Not found", { status: 404 });
  const sp = new URL(req.url).searchParams;
  const res = await versionDownload(v, v.contract, sp.get("as") === "pdf" ? "pdf" : "edit");
  // view=1: show a PDF inside the page (approvers read it before deciding) instead of downloading it.
  if (sp.get("view") === "1" && res.headers.get("Content-Type") === "application/pdf") {
    res.headers.set("Content-Disposition", (res.headers.get("Content-Disposition") ?? "").replace(/^attachment/, "inline"));
  }
  return res;
}
