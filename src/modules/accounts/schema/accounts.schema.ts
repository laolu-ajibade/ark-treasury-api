import { z } from "zod";

export const createAccountSchema = z.object({
  entityName: z.string().min(2).max(120).trim(),
  bankName: z.string().min(2).max(80).trim(),
  senderDomains: z.array(z.string().min(2).trim().toLowerCase()).min(1),
  accountMask: z.string().min(4).max(20).trim(),
  aliases: z.array(z.string().min(1).trim()).default([]),
  openingBalance: z.coerce.number().nonnegative(),
  openingBalanceAsOf: z.string().datetime().optional(),
  liquidityFloor: z.coerce.number().nonnegative(),
  largeOutgoingThreshold: z.coerce.number().nonnegative(),
});

export const updateAccountSchema = createAccountSchema.partial();

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
