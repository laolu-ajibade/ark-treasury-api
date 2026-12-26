import { z } from "zod";

export const askIntelligenceSchema = z.object({
  question: z.string().min(3, "Please enter a question").max(1000).trim(),
  accountId: z.string().optional(),
});

export type AskIntelligenceInput = z.infer<typeof askIntelligenceSchema>;
