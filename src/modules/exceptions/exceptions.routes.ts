import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import {
  bulkDismissExceptionsSchema,
  exceptionFilterSchema,
  reprocessExceptionSchema,
  triageNoteSchema,
} from "./schema/exceptions.schema.js";
import {
  bulkDismissExceptions,
  dismissException,
  listExceptions,
  reprocessUnmappedException,
} from "./services/exceptions.service.js";

const idParamSchema = z.object({ id: z.string().min(1) });

export async function exceptionsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const filters = parseWithSchema(exceptionFilterSchema, request.query);
      const items = await listExceptions(filters);
      return reply.success(items);
    },
  );

  app.post(
    "/bulk-dismiss",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = parseWithSchema(bulkDismissExceptionsSchema, request.body);
      const result = await bulkDismissExceptions(body.ids, body.note, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(result, 200, `${result.dismissedCount} exceptions dismissed`);
    },
  );

  app.post(
    "/:id/dismiss",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(idParamSchema, request.params);
      const body = parseWithSchema(triageNoteSchema, request.body ?? {});
      const updated = await dismissException(id, body.note, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(updated, 200, "Exception dismissed");
    },
  );

  app.post(
    "/:id/reprocess",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(idParamSchema, request.params);
      const body = parseWithSchema(reprocessExceptionSchema, request.body);
      const updated = await reprocessUnmappedException(id, body.accountId, body.note, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(updated, 200, "Exception reprocessed and posted to ledger");
    },
  );
}
