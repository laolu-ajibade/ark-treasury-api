import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import { createAccountSchema, updateAccountSchema } from "./schema/accounts.schema.js";
import {
  createAccount,
  deleteAccount,
  listAccounts,
  updateAccount,
} from "./services/accounts.service.js";

const idParamSchema = z.object({ id: z.string().min(1) });
const deleteQuerySchema = z.object({
  deleteRecords: z.enum(["true", "false"]).optional().default("false"),
});

export async function accountsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    { preHandler: [authenticate] },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const accounts = await listAccounts();
      return reply.success(accounts);
    },
  );

  app.post(
    "/",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(createAccountSchema, request.body);
      const created = await createAccount(input, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(created, 201, "Account registered");
    },
  );

  app.patch(
    "/:id",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(idParamSchema, request.params);
      const input = parseWithSchema(updateAccountSchema, request.body);
      const updated = await updateAccount(id, input, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(updated, 200, "Account updated");
    },
  );

  app.delete(
    "/:id",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(idParamSchema, request.params);
      const { deleteRecords } = parseWithSchema(deleteQuerySchema, request.query);
      const result = await deleteAccount(id, deleteRecords === "true", {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(result, 200, "Account deleted");
    },
  );
}
