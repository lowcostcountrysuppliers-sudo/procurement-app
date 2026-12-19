import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string; attId: string }> }) {
  const { token, attId } = await params;
  const a = await db.poAttachment.findFirst({ where: { id: attId, po: { ackToken: token, status: { not: "CANCELLED" } } } });
  if (!a) return new Response("Not found", { status: 404 });
  return fileResponse(a);
}
