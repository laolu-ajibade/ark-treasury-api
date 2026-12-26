import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../../lib/prisma.js";
import { authenticate } from "../../middlewares/auth.js";

async function listAuditLogs(_request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const logs = await prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return reply.success(logs);
}

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  app.get("/", { preHandler: [authenticate] }, listAuditLogs);
}
