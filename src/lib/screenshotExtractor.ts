import { z } from "zod";
import type { ExtractedAlertFields } from "../types/index.js";
import { parseWatOrIsoTimestamp } from "../utils/timezone.js";
import { generateWithGeminiImageFallback } from "./geminiClient.js";

const screenshotJsonSchema = z.object({
  bankName: z.string().nullable().default(null),
  accountMask: z.string().nullable().default(null),
  direction: z.enum(["CREDIT", "DEBIT"]).nullable().default(null),
  amount: z.number().positive().nullable().default(null),
  reference: z.string().nullable().default(null),
  counterparty: z.string().nullable().default(null),
  narration: z.string().nullable().default(null),
  transactionTimeWat: z.string().nullable().default(null),
  bankReportedBalance: z.number().nonnegative().nullable().default(null),
  isFailedAttempt: z.boolean().default(false),
  isNonTransactionNotice: z.boolean().default(false),
  extractedText: z.string().default(""),
});

export async function extractBankAlertFromScreenshot(params: {
  buffer: Buffer;
  mimeType: string;
}): Promise<{ extracted: ExtractedAlertFields; extractedText: string }> {
  const systemInstruction = [
    "You extract structured Nigerian bank transaction alert fields from a screenshot image.",
    "Return ONLY valid JSON matching this schema with no markdown fences:",
    '{"bankName": string|null, "accountMask": string|null, "direction": "CREDIT"|"DEBIT"|null, "amount": number|null, "reference": string|null, "counterparty": string|null, "narration": string|null, "transactionTimeWat": string|null, "bankReportedBalance": number|null, "isFailedAttempt": boolean, "isNonTransactionNotice": boolean, "extractedText": string}',
    "CRITICAL: Never invent or guess any missing, blurry, or cropped field. Use null if uncertain.",
  ].join(" ");

  const userPrompt =
    "Extract all visible bank alert fields from this screenshot. Normalize accountMask to '*1234' format if last 4 digits are visible.";

  try {
    const response = await generateWithGeminiImageFallback(
      systemInstruction,
      userPrompt,
      params.buffer.toString("base64"),
      params.mimeType,
    );

    const cleanedJson = response.text
      .replace(/^```json\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const parsedRaw: unknown = JSON.parse(cleanedJson);
    const data = screenshotJsonSchema.parse(parsedRaw);

    const transactionTimeUtc = data.transactionTimeWat
      ? parseWatOrIsoTimestamp(data.transactionTimeWat)
      : null;

    const parseIssues: string[] = [];
    if (!data.isNonTransactionNotice && !data.isFailedAttempt) {
      if (!data.accountMask) parseIssues.push("Missing account mask in screenshot");
      if (!data.direction) parseIssues.push("Missing or ambiguous direction in screenshot");
      if (data.amount === null) parseIssues.push("Missing or unreadable NGN amount in screenshot");
      if (!data.reference) parseIssues.push("Missing transaction reference in screenshot");
      if (!transactionTimeUtc) parseIssues.push("Missing or unreadable timestamp in screenshot");
    }

    return {
      extractedText: data.extractedText || "Screenshot alert parsed",
      extracted: {
        bankName: data.bankName,
        senderDomain: data.bankName?.toLowerCase().includes("bank a")
          ? "bank-a.example"
          : data.bankName?.toLowerCase().includes("bank b")
            ? "bank-b.example"
            : null,
        accountMask: data.accountMask,
        direction: data.direction,
        amount: data.amount,
        currency: data.amount !== null ? "NGN" : null,
        reference: data.reference,
        counterparty: data.counterparty ?? data.narration ?? "Screenshot Counterparty",
        narration: data.narration ?? "Screenshot bank alert",
        transactionTimeUtc,
        bankReportedBalance: data.bankReportedBalance,
        isFailedAttempt: data.isFailedAttempt,
        isNonTransactionNotice: data.isNonTransactionNotice,
        isForwardOrResend: false,
        parseIssues,
      },
    };
  } catch {
    return {
      extractedText: "Screenshot could not be parsed automatically; quarantined for manual review.",
      extracted: {
        bankName: null,
        senderDomain: null,
        accountMask: null,
        direction: null,
        amount: null,
        currency: null,
        reference: null,
        counterparty: null,
        narration: null,
        transactionTimeUtc: null,
        bankReportedBalance: null,
        isFailedAttempt: false,
        isNonTransactionNotice: false,
        isForwardOrResend: false,
        parseIssues: [
          "Screenshot OCR unavailable or unreadable; quarantined without inventing data",
        ],
      },
    };
  }
}
