import { z } from "zod";

export const exceptionFilterSchema = z.object({
  category: z
    .enum([
      "DUPLICATE_OR_RESEND",
      "FAILED_ATTEMPT",
      "INCOMPLETE_OR_UNREADABLE",
      "UNMAPPED_ACCOUNT",
      "NON_TRANSACTION_NOTICE",
    ])
    .optional(),
  status: z.enum(["OPEN", "RESOLVED", "DISMISSED"]).optional(),
});

export const triageNoteSchema = z.object({
  note: z.string().max(500).trim().optional(),
});

export const reprocessExceptionSchema = z.object({
  accountId: z.string().min(1, "Target accountId is required"),
  note: z.string().max(500).trim().optional(),
});
