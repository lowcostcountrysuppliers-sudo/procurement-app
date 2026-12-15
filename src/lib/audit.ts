import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

export async function audit(entry: {
  tenantId: string;
  userId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}) {
  await db.auditLog.create({ data: entry });
}
