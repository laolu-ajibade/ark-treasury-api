import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ValidationError } from "../../lib/errors.js";
import { authenticate } from "../../middlewares/auth.js";
import { ingestEmailExport, listIngestionBatches } from "./services/ingestion.service.js";

export async function ingestionRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/batches",
    { preHandler: [authenticate] },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const batches = await listIngestionBatches();
      return reply.success(batches);
    },
  );

  app.post(
    "/upload",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const file = await request.file();
      if (!file) {
        throw new ValidationError("Please attach a .mbox or .csv export file");
      }

      const contentBuffer = await file.toBuffer();
      const result = await ingestEmailExport({
        filename: file.filename,
        contentBuffer,
        actor: { id: request.user.sub, email: request.user.email },
      });

      return reply.success(result, 201, "Email export ingested");
    },
  );
}
