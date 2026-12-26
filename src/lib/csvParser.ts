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

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const name of candidates) {
    const idx = headers.indexOf(name);
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseNumericCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[NGN₦,\s]/gi, "").trim();
  if (!cleaned) return null;
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function parseStatementRows(headers: string[], rows: string[][]): ParsedRawEmailInput[] {
  const col = {
    date: findColumnIndex(headers, ["date", "transaction date", "value date", "posted date"]),
    ref: findColumnIndex(headers, ["reference", "ref", "txn id", "transaction id", "trans ref"]),
    narration: findColumnIndex(headers, [
      "narration",
      "description",
      "remarks",
      "details",
      "particulars",
    ]),
    debit: findColumnIndex(headers, ["debit", "withdrawal", "dr", "outflow"]),
    credit: findColumnIndex(headers, ["credit", "deposit", "cr", "inflow"]),
    amount: findColumnIndex(headers, ["amount"]),
    type: findColumnIndex(headers, ["type", "direction", "dr/cr"]),
    balance: findColumnIndex(headers, ["balance", "running balance", "closing balance"]),
    account: findColumnIndex(headers, ["account", "account mask", "mask", "account no"]),
    from: findColumnIndex(headers, ["from", "sender", "bank", "bank email"]),
  };

  const results: ParsedRawEmailInput[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const rawDateHeader = col.date >= 0 ? (row[col.date]?.trim() ?? "") : "";
    const narration = col.narration >= 0 ? (row[col.narration]?.trim() ?? "") : "";
    const ref = col.ref >= 0 ? (row[col.ref]?.trim() ?? "") : `STMT-${r}`;
    const mask = col.account >= 0 ? (row[col.account]?.trim() ?? "") : "";
    const fromAddress =
      col.from >= 0 && row[col.from]?.trim()
        ? row[col.from].trim()
        : "statement-import@bank.example";

    const debitVal = col.debit >= 0 ? parseNumericCell(row[col.debit]) : null;
    const creditVal = col.credit >= 0 ? parseNumericCell(row[col.credit]) : null;
    const genericAmt = col.amount >= 0 ? parseNumericCell(row[col.amount]) : null;
    const typeCell = col.type >= 0 ? (row[col.type]?.trim().toUpperCase() ?? "") : "";

    let direction: "CREDIT" | "DEBIT" | null = null;
    let amount: number | null = null;
    if (creditVal !== null) {
      direction = "CREDIT";
      amount = creditVal;
    } else if (debitVal !== null) {
      direction = "DEBIT";
      amount = debitVal;
    } else if (genericAmt !== null) {
      direction = typeCell.startsWith("CR") ? "CREDIT" : "DEBIT";
      amount = genericAmt;
    }

    const balanceVal = col.balance >= 0 ? parseNumericCell(row[col.balance]) : null;
    const sentAtUtc = parseWatOrIsoTimestamp(rawDateHeader) ?? new Date();

    const lines = [
      mask ? `Account: ${mask}` : "",
      `Reference: ${ref}`,
      direction ? `Transaction Type: ${direction}` : "",
      amount !== null ? `Amount: NGN ${amount.toFixed(2)}` : "",
      narration ? `Description: ${narration}` : "",
      balanceVal !== null ? `Balance: NGN ${balanceVal.toFixed(2)}` : "",
      rawDateHeader ? `Transaction Date: ${rawDateHeader}` : "",
    ].filter(Boolean);

    results.push({
      messageId: `stmt-${ref}-${rawDateHeader}`.replace(/\s+/g, "-").toLowerCase(),
      fromAddress,
      toAddress: null,
      subject: `Bank Statement | ${direction ?? "ENTRY"} | ${mask || "UNSPECIFIED"}`,
      rawDateHeader,
      sentAtUtc,
      mimeType: "text/plain",
      rawTextBody: lines.join("\n"),
      rawHtmlBody: null,
      rawHeaders: null,
    });
  }

  return results;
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

  if (idx.body === -1 && idx.subject === -1) {
    return parseStatementRows(headers, rows);
  }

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
