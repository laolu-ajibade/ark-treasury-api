import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { disconnectPrisma } from "./lib/prisma.js";

async function start(): Promise<void> {
  const app = await buildApp();

  const shutdown = async (): Promise<void> => {
    await app.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  logger.info({ port: env.PORT, env: env.NODE_ENV }, "server_listening");
}

start().catch((error: unknown) => {
  const msg = error instanceof Error ? error.message : "Failed to start server";
  logger.error({ err: msg }, "server_startup_error");
  process.exit(1);
});
