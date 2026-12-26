import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { sendSafeAiError } from "../../lib/aiError.js";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import { askIntelligenceSchema } from "./schema/intelligence.schema.js";
import { askIntelligence, getIntelligenceSummary } from "./services/intelligence.service.js";

const summaryQuerySchema = z.object({
  refresh: z.enum(["true", "false"]).optional(),
});

export async function intelligenceRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/summary",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { refresh } = parseWithSchema(summaryQuerySchema, request.query);
      try {
        const summary = await getIntelligenceSummary(refresh === "true");
        return reply.success(summary);
      } catch (err: unknown) {
        return sendSafeAiError(reply, "Intelligence Summary", err);
      }
    },
  );

  app.post(
    "/ask",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = parseWithSchema(askIntelligenceSchema, request.body);
      try {
        const result = await askIntelligence(body);
        return reply.success(result);
      } catch (err: unknown) {
        return sendSafeAiError(reply, "Intelligence Ask", err);
      }
    },
  );
}
