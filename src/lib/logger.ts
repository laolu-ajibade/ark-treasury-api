import pino from "pino";
import { env } from "../config/env.js";

const isProd = env.NODE_ENV === "production";
const isTest = env.NODE_ENV === "test";

export const logger = pino({
  level: isTest ? "silent" : isProd ? "info" : "debug",
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  ...(!isProd && !isTest
    ? {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }
    : {}),
});
