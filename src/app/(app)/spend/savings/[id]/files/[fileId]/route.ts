import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { canViewSavings, savingsWhere } from "@/lib/savings";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const user = await getCurrentUser(), { id, fileId } = await params;
  if (!user || !canViewSavings(user)) return new Response("Not allowed", { status: 403 });
  const file = await db.savingFile.findFirst({ where: { id: fileId, savingId: id, saving: savingsWhere(user) } });
  return file ? fileResponse(file) : new Response("Not found", { status: 404 });
}
