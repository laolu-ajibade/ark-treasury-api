import type { Prisma } from "@prisma/client";
import type { prisma } from "../../../lib/prisma.js";

export async function recordAuditLog(
  tx: Prisma.TransactionClient | typeof prisma,
  params: {
    actorId?: string | null;
    actorEmail?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    metadataJson?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: params.actorId ?? null,
      actorEmail: params.actorEmail ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      ...(params.metadataJson !== undefined ? { metadataJson: params.metadataJson } : {}),
    },
  });
}
