import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { PAGINATION } from "../../config/constants/index.js";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import {
  getPortfolioSummary,
  getTransactionSourceEmail,
  listAccountTransactions,
  listAllTransactions,
} from "./services/transactions.service.js";

const accountIdParamSchema = z.object({ accountId: z.string().min(1) });
const txIdParamSchema = z.object({ id: z.string().min(1) });
const ledgerQuerySchema = z.object({
  direction: z.enum(["CREDIT", "DEBIT"]).optional(),
  search: z.string().optional(),
});
const allTransactionsQuerySchema = z.object({
  direction: z.enum(["CREDIT", "DEBIT"]).optional(),
  accountStatus: z.enum(["ACTIVE", "DELETED"]).optional(),
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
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

export async function transactionsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = parseWithSchema(allTransactionsQuerySchema, request.query);
      const result = await listAllTransactions(query);
      return reply.success(result);
    },
  );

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
