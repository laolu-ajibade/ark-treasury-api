import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { PAGINATION } from "../../config/constants/index.js";
import { prisma } from "../../lib/prisma.js";
import { authenticate } from "../../middlewares/auth.js";
import { formatUtcToWat } from "../../utils/timezone.js";
import { parseWithSchema } from "../../utils/zodHelper.js";

const auditQuerySchema = z.object({
  action: z.string().optional(),
  search: z.string().optional(),
  sort: z.enum(["asc", "desc"]).optional().default("desc"),
  page: z.coerce.number().int().min(1).optional().default(PAGINATION.DEFAULT_PAGE),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_PAGE_SIZE)
    .optional()
    .default(PAGINATION.DEFAULT_PAGE_SIZE),
});

async function listAuditLogs(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const { action, search, sort, page, pageSize } = parseWithSchema(auditQuerySchema, request.query);
  const q = search?.trim();

  const where = {
    ...(action ? { action } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q, mode: "insensitive" as const } },
            { entityType: { contains: q, mode: "insensitive" as const } },
            { entityId: { contains: q, mode: "insensitive" as const } },
            { actorEmail: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: sort },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = logs.map((log) => ({
    id: log.id,
    actorId: log.actorId,
    actorEmail: log.actorEmail,
    action: log.action,
    entityType: log.entityType,
    entityId: log.entityId,
    metadataJson: log.metadataJson,
    createdAt: log.createdAt.toISOString(),
    createdAtWat: formatUtcToWat(log.createdAt),
  }));

  return reply.success({
    items,
    total,
    page,
    pageSize,
    totalPages,
  });
}

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  app.get("/", { preHandler: [authenticate] }, listAuditLogs);
}
