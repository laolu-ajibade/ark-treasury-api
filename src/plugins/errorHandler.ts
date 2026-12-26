import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof AppError) {
      logger.warn({ reqId: request.id, code: error.code, status: error.statusCode }, "app_error");
      return reply.code(error.statusCode).send({
        success: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      });
    }

    if (error instanceof ZodError) {
      return reply.code(400).send({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request input",
          details: error.flatten().fieldErrors,
        },
      });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        return reply.code(409).send({
          success: false,
          error: { code: "CONFLICT", message: "A record with those unique fields already exists" },
        });
      }
      if (error.code === "P2025") {
        return reply.code(404).send({
          success: false,
          error: { code: "NOT_FOUND", message: "Requested record was not found" },
        });
      }
    }

    const message = error instanceof Error ? error.message : "Unexpected server error";
    logger.error({ reqId: request.id, err: message }, "unhandled_server_error");

    return reply.code(500).send({
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: env.NODE_ENV === "production" ? "An unexpected error occurred" : message,
      },
    });
  });
}
