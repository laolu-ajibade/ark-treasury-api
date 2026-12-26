import type { FastifyRequest } from "fastify";
import { UnauthorizedError } from "../lib/errors.js";
import type { JwtPayload } from "../types/index.js";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: JwtPayload;
    user: JwtPayload;
  }
}

export async function authenticate(request: FastifyRequest): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    throw new UnauthorizedError("Invalid or expired access token");
  }
}
