import type { ParsedRawEmailInput } from "../types/index.js";
import { parseWatOrIsoTimestamp } from "../utils/timezone.js";
import { htmlToPlainText } from "./htmlCleaner.js";

function decodeTransferEncoding(body: string, encoding: string | undefined): string {
  const enc = (encoding ?? "").trim().toLowerCase();
  if (enc === "base64") {
    return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf-8");
  }
  if (enc === "quoted-printable") {
    return body
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
  }
  return body;
}

function parseHeaders(headerBlock: string): Record<string, string> {
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const headers: Record<string, string> = {};

  for (const line of unfolded.split(/\r?\n/)) {
    const colonIndex = line.indexOf(":");
    if (colonIndex <= 0) continue;
    const key = line.slice(0, colonIndex).trim().toLowerCase();
    const val = line.slice(colonIndex + 1).trim();
    headers[key] = val;
  }

  return headers;
}

function extractMultipartBodies(
  body: string,
  contentType: string,
): { textBody: string | null; htmlBody: string | null } {
  const boundaryMatch = /boundary="?([^";\s]+)"?/i.exec(contentType);
  if (!boundaryMatch) {
    return { textBody: body, htmlBody: null };
  }

  const boundary = boundaryMatch[1];
  const parts = body.split(`--${boundary}`);
  let textBody: string | null = null;
  let htmlBody: string | null = null;

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "--") continue;
    const splitMatch = /\r?\n\r?\n/.exec(trimmed);
    if (!splitMatch) continue;

    const partHeaders = parseHeaders(trimmed.slice(0, splitMatch.index));
    const partBody = trimmed.slice(splitMatch.index + splitMatch[0].length);
    const decoded = decodeTransferEncoding(partBody, partHeaders["content-transfer-encoding"]);
    const partType = (partHeaders["content-type"] ?? "text/plain").toLowerCase();

    if (partType.includes("multipart/") && partType.includes("boundary=")) {
      const nested = extractMultipartBodies(decoded, partHeaders["content-type"] ?? "");
      textBody = textBody ?? nested.textBody;
      htmlBody = htmlBody ?? nested.htmlBody;
    } else if (partType.includes("text/html")) {
      htmlBody = decoded.trim();
    } else if (partType.includes("text/plain")) {
      textBody = decoded.trim();
    }
  }

  return { textBody, htmlBody };
}

export function parseMboxEmails(mboxContent: string): ParsedRawEmailInput[] {
  const normalized = mboxContent.replace(/\r\n/g, "\n");
  const rawMessages = normalized
    .split(/^From [^\n]*\n/m)
    .filter((chunk) => chunk.trim().length > 0);
  const results: ParsedRawEmailInput[] = [];

  for (const rawMsg of rawMessages) {
    const splitMatch = /\n\n/.exec(rawMsg);
    if (!splitMatch) continue;

    const rawHeaders = rawMsg.slice(0, splitMatch.index).trim();
    const rawBodySection = rawMsg.slice(splitMatch.index + splitMatch[0].length);
    const headers = parseHeaders(rawHeaders);

    const contentType = headers["content-type"] ?? "text/plain";
    const lowerCt = contentType.toLowerCase();

    let rawTextBody = "";
    let rawHtmlBody: string | null = null;

    if (lowerCt.includes("multipart/")) {
      const extracted = extractMultipartBodies(rawBodySection, contentType);
      rawHtmlBody = extracted.htmlBody;
      rawTextBody = extracted.textBody ?? (rawHtmlBody ? htmlToPlainText(rawHtmlBody) : "");
    } else {
      const decoded = decodeTransferEncoding(rawBodySection, headers["content-transfer-encoding"]);
      if (lowerCt.includes("text/html") || /<html|<body|<div/i.test(decoded)) {
        rawHtmlBody = decoded.trim();
        rawTextBody = htmlToPlainText(rawHtmlBody);
      } else {
        rawTextBody = decoded.trim();
      }
    }

    const rawDateHeader = headers.date ?? "";
    const sentAtUtc = parseWatOrIsoTimestamp(rawDateHeader) ?? new Date();
    const mimeType = lowerCt.split(";")[0]?.trim() || "text/plain";

    results.push({
      messageId: headers["message-id"] ?? null,
      fromAddress: headers.from ?? "",
      toAddress: headers.to ?? null,
      subject: headers.subject ?? "",
      rawDateHeader,
      sentAtUtc,
      mimeType,
      rawTextBody,
      rawHtmlBody,
      rawHeaders,
    });
  }

  return results;
}
