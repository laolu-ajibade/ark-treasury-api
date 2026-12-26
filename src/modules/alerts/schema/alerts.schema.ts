import { z } from "zod";

export const alertFilterSchema = z.object({
  accountId: z.string().optional(),
  ruleType: z.enum(["LOW_LIQUIDITY", "LARGE_OUTGOING_TRANSFER"]).optional(),
  status: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED"]).optional(),
});

export const alertActionSchema = z.object({
  note: z.string().max(500).trim().optional(),
});
