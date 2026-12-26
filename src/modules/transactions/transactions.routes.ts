import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import {
  getPortfolioSummary,
  getTransactionSourceEmail,
  listAccountTransactions,
} from "./services/transactions.service.js";

const accountIdParamSchema = z.object({ accountId: z.string().min(1) });
const txIdParamSchema = z.object({ id: z.string().min(1) });
const ledgerQuerySchema = z.object({
  direction: z.enum(["CREDIT", "DEBIT"]).optional(),
  search: z.string().optional(),
});

export async function transactionsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/portfolio",
    { preHandler: [authenticate] },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const summary = await getPortfolioSummary();
      return reply.success(summary);
    },
  );

  app.get(
    "/account/:accountId",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { accountId } = parseWithSchema(accountIdParamSchema, request.params);
      const query = parseWithSchema(ledgerQuerySchema, request.query);
      const rows = await listAccountTransactions({
        accountId,
        direction: query.direction,
        search: query.search,
      });
      return reply.success(rows);
    },
  );

  app.get(
    "/:id/source-email",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(txIdParamSchema, request.params);
      const source = await getTransactionSourceEmail(id);
      return reply.success(source);
    },
  );
}
