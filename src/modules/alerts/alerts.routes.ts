import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ALERT_STATUS } from "../../config/constants/index.js";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import { alertActionSchema, alertFilterSchema } from "./schema/alerts.schema.js";
import { listAlerts, updateAlertStatus } from "./services/alerts.service.js";

const idParamSchema = z.object({ id: z.string().min(1) });

export async function alertsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const filters = parseWithSchema(alertFilterSchema, request.query);
      const alerts = await listAlerts(filters);
      return reply.success(alerts);
    },
  );

  app.post(
    "/:id/acknowledge",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(idParamSchema, request.params);
      const body = parseWithSchema(alertActionSchema, request.body ?? {});
      const updated = await updateAlertStatus(id, ALERT_STATUS.ACKNOWLEDGED, body.note, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(updated, 200, "Alert acknowledged");
    },
  );

  app.post(
    "/:id/resolve",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = parseWithSchema(idParamSchema, request.params);
      const body = parseWithSchema(alertActionSchema, request.body ?? {});
      const updated = await updateAlertStatus(id, ALERT_STATUS.RESOLVED, body.note, {
        id: request.user.sub,
        email: request.user.email,
      });
      return reply.success(updated, 200, "Alert resolved");
    },
  );
}
