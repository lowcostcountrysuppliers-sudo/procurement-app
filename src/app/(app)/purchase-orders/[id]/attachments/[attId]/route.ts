import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenPO } from "@/lib/po";
import { fileResponse } from "@/lib/files";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; attId: string }> }) {
  const user = await getCurrentUser();
  const { id, attId } = await params;
  if (!user || !(await canOpenPO(user, id))) return new Response("Not allowed", { status: 403 });
  const a = await db.poAttachment.findFirst({ where: { id: attId, poId: id, po: { tenantId: user.tenantId } } });
  if (!a) return new Response("Not found", { status: 404 });
  return fileResponse(a);
}

