import type { FastifyInstance, FastifyReply } from "fastify";

declare module "fastify" {
  interface FastifyReply {
    success<T>(data: T, statusCode?: number, message?: string): FastifyReply;
  }
}

export function registerResponseHelpers(app: FastifyInstance): void {
  app.decorateReply("success", function success<
    T,
  >(this: FastifyReply, data: T, statusCode = 200, message?: string): FastifyReply {
    return this.code(statusCode).send({
      success: true,
      data,
      ...(message ? { message } : {}),
    });
  });
}
