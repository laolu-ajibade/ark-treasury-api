import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { RATE_LIMIT } from "../config/constants/index.js";

export async function registerRateLimit(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, {
    max: RATE_LIMIT.GLOBAL_MAX,
    timeWindow: RATE_LIMIT.GLOBAL_WINDOW,
  });
}
