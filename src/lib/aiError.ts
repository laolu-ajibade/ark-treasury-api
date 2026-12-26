import type { FastifyReply } from "fastify";

export const SAFE_AI_ERROR_MESSAGE =
  "Our AI service is temporarily busy. Please wait a moment and try again.";

export interface SafeAiErrorResponse {
  status: 503;
  headers: { "Content-Type": "application/json" };
  body: { error: string };
}

export function createSafeAiErrorResponse(context: string, err: unknown): SafeAiErrorResponse {
  console.error(`[${context}] error:`, err);
  return {
    status: 503,
    headers: { "Content-Type": "application/json" },
    body: { error: SAFE_AI_ERROR_MESSAGE },
  };
}

export function sendSafeAiError(reply: FastifyReply, context: string, err: unknown): FastifyReply {
  const safe = createSafeAiErrorResponse(context, err);
  return reply.code(safe.status).headers(safe.headers).send(safe.body);
}
