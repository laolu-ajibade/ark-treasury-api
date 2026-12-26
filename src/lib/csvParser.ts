import type { ParsedRawEmailInput } from "../types/index.js";
import { parseWatOrIsoTimestamp } from "../utils/timezone.js";
import { htmlToPlainText } from "./htmlCleaner.js";

function parseCsvRecords(content: string): string[][] {
  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  const normalized = content.replace(/\r\n/g, "\n");

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.length > 0)) {
      records.push(currentRow);
    }
  }

  return records;
}

export function parseCsvEmails(csvContent: string): ParsedRawEmailInput[] {
  const rows = parseCsvRecords(csvContent);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = {
    messageId: headers.indexOf("message-id"),
    from: headers.indexOf("from"),
    to: headers.indexOf("to"),
    date: headers.indexOf("date"),
    subject: headers.indexOf("subject"),
    contentType: headers.indexOf("content-type"),
    body: headers.indexOf("body"),
  };

  const results: ParsedRawEmailInput[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const messageId = idx.messageId >= 0 ? row[idx.messageId]?.trim() || null : null;
    const fromAddress = idx.from >= 0 ? row[idx.from]?.trim() || "" : "";
    const toAddress = idx.to >= 0 ? row[idx.to]?.trim() || null : null;
    const rawDateHeader = idx.date >= 0 ? row[idx.date]?.trim() || "" : "";
    const subject = idx.subject >= 0 ? row[idx.subject]?.trim() || "" : "";
    const mimeType =
      idx.contentType >= 0 ? row[idx.contentType]?.trim() || "text/plain" : "text/plain";
    const rawBody = idx.body >= 0 ? (row[idx.body] ?? "") : "";

    const isHtml = mimeType.toLowerCase().includes("html") || /<html|<body|<div/i.test(rawBody);
    const rawHtmlBody = isHtml ? rawBody.trim() : null;
    const rawTextBody = isHtml ? htmlToPlainText(rawBody) : rawBody.trim();
    const sentAtUtc = parseWatOrIsoTimestamp(rawDateHeader) ?? new Date();

    results.push({
      messageId,
      fromAddress,
      toAddress,
      subject,
      rawDateHeader,
      sentAtUtc,
      mimeType,
      rawTextBody,
      rawHtmlBody,
      rawHeaders: null,
    });
  }

  return results;
}
