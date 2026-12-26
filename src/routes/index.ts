import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma.js";
import { accountsRoutes } from "../modules/accounts/accounts.routes.js";
import { alertsRoutes } from "../modules/alerts/alerts.routes.js";
import { auditRoutes } from "../modules/audit/audit.routes.js";
import { authRoutes } from "../modules/auth/auth.routes.js";
import { exceptionsRoutes } from "../modules/exceptions/exceptions.routes.js";
import { ingestionRoutes } from "../modules/ingestion/ingestion.routes.js";
import { intelligenceRoutes } from "../modules/intelligence/intelligence.routes.js";
import { transactionsRoutes } from "../modules/transactions/transactions.routes.js";

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/health", async (_request, reply) => {
    await prisma.$queryRaw`SELECT 1`;
    return reply.success({ status: "ok", database: "connected" });
  });

  await app.register(authRoutes, { prefix: "/api/v1/auth" });
  await app.register(accountsRoutes, { prefix: "/api/v1/accounts" });
  await app.register(ingestionRoutes, { prefix: "/api/v1/ingestion" });
  await app.register(transactionsRoutes, { prefix: "/api/v1/transactions" });
  await app.register(exceptionsRoutes, { prefix: "/api/v1/exceptions" });
  await app.register(alertsRoutes, { prefix: "/api/v1/alerts" });
  await app.register(intelligenceRoutes, { prefix: "/api/v1/intelligence" });
  await app.register(auditRoutes, { prefix: "/api/v1/audit" });
}
