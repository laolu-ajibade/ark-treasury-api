import { createHash } from "node:crypto";

export function sha256(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function normalizeForHash(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim().toLowerCase();
}

export function computeCanonicalEmailHash(params: {
  messageId: string | null;
  fromAddress: string;
  subject: string;
  sentAtUtc: Date;
  rawTextBody: string;
}): string {
  const normalizedMessageId = params.messageId ? params.messageId.trim().toLowerCase() : "";
  const canonicalPayload = [
    normalizedMessageId,
    normalizeForHash(params.fromAddress),
    normalizeForHash(params.subject),
    params.sentAtUtc.toISOString(),
    normalizeForHash(params.rawTextBody),
  ].join("|");

  return sha256(canonicalPayload);
}
