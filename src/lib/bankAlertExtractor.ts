import type { ExtractedAlertFields, ParsedRawEmailInput } from "../types/index.js";
import { parseWatOrIsoTimestamp } from "../utils/timezone.js";

function parseStrictNairaAmount(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/NGN|₦|N/gi, "")
    .replace(/,/g, "")
    .trim();

  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }

  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function extractSenderDomain(fromAddress: string): string | null {
  const match = /@([A-Za-z0-9.-]+)/.exec(fromAddress);
  return match ? match[1].toLowerCase() : null;
}

function extractAccountMask(text: string, subject: string): string | null {
  const acctLine = /(?:Account|A\/c\s*No|Acct)\s*[:\-]?\s*([*X\d]{4,16})/i.exec(text);
  if (acctLine) {
    const digits = /(\d{4})$/.exec(acctLine[1]);
    if (digits) return `*${digits[1]}`;
  }

  const subjectMask = /[*X]{1,6}(\d{4})\b/.exec(subject);
  if (subjectMask) {
    return `*${subjectMask[1]}`;
  }

  return null;
}

function extractCounterparty(narration: string | null): string {
  if (!narration) return "Unspecified Counterparty";
  const cleaned = narration
    .replace(/^(?:Transfer\s+(?:to|from)|Payment\s+(?:to|from))\s+/i, "")
    .trim();
  return cleaned || narration;
}

export function extractBankAlertFields(email: ParsedRawEmailInput): ExtractedAlertFields {
  const combinedText = `${email.subject}\n${email.rawTextBody}`;
  const lowerSubject = email.subject.toLowerCase();
  const lowerBody = email.rawTextBody.toLowerCase();

  const senderDomain = extractSenderDomain(email.fromAddress);
  const isForwardOrResend = /^(?:fwd|fw|re)\s*:/i.test(email.subject.trim());

  const isNonTransactionNotice =
    lowerSubject.includes("maintenance") ||
    lowerSubject.includes("service update") ||
    lowerSubject.includes("newsletter") ||
    lowerBody.includes("scheduled maintenance") ||
    lowerBody.includes("service update") ||
    lowerBody.includes("one-time password") ||
    lowerBody.includes("security notice");

  const isFailedAttempt =
    lowerSubject.includes("unsuccessful") ||
    lowerSubject.includes("failed") ||
    lowerSubject.includes("attempt") ||
    lowerBody.includes("unsuccessful") ||
    lowerBody.includes("transaction failed") ||
    lowerBody.includes("declined");

  let bankName: string | null = null;
  if (
    senderDomain?.includes("bank-a") ||
    lowerSubject.includes("bank a") ||
    lowerBody.includes("bank a")
  ) {
    bankName = "Bank A";
  } else if (
    senderDomain?.includes("bank-b") ||
    lowerSubject.includes("bank b") ||
    lowerBody.includes("bank b")
  ) {
    bankName = "Bank B";
  }

  const accountMask = extractAccountMask(email.rawTextBody, email.subject);

  // Direction
  let direction: "CREDIT" | "DEBIT" | null = null;
  const typeMatch = /Transaction Type\s*:\s*(CREDIT|DEBIT)/i.exec(email.rawTextBody);
  if (typeMatch) {
    direction = typeMatch[1].toUpperCase() as "CREDIT" | "DEBIT";
  } else if (/Deposit\s+posted|Credit\s+posted|\|\s*CR\s*\|/i.test(combinedText)) {
    direction = "CREDIT";
  } else if (/Withdrawal\s+posted|Debit\s+posted|\|\s*DR\s*\|/i.test(combinedText)) {
    direction = "DEBIT";
  } else if (lowerSubject.includes("credit alert")) {
    direction = "CREDIT";
  } else if (lowerSubject.includes("debit alert")) {
    direction = "DEBIT";
  }

  // Amount
  const amountLineMatch =
    /(?:Amount|Withdrawal\s+posted|Deposit\s+posted|Credit\s+posted|Debit\s+posted)\s*:\s*([^\n]+)/i.exec(
      email.rawTextBody,
    );
  const amount = parseStrictNairaAmount(amountLineMatch?.[1]);

  // Currency
  const currency =
    amountLineMatch?.[1] && /NGN|₦/i.test(amountLineMatch[1])
      ? "NGN"
      : amount !== null
        ? "NGN"
        : null;

  // Reference
  const refMatch = /(?:Reference|Txn\s*ID|Ref)\s*:\s*([A-Za-z0-9_-]+)/i.exec(email.rawTextBody);
  const reference = refMatch?.[1]?.trim() ?? null;

  // Narration & Counterparty
  const narrationMatch = /(?:Narration|Description)\s*:\s*([^\n]+)/i.exec(email.rawTextBody);
  const narration = narrationMatch?.[1]?.trim() ?? null;
  const counterparty = extractCounterparty(narration);

  // Transaction Time
  const dateLineMatch = /(?:Transaction\s+Date|Value\s+Date)\s*:\s*([^\n]+)/i.exec(
    email.rawTextBody,
  );
  const transactionTimeUtc = dateLineMatch?.[1]
    ? parseWatOrIsoTimestamp(dateLineMatch[1])
    : email.sentAtUtc;

  // Bank-Reported Balance (Optional)
  const balLineMatch = /(?:Available\s+Balance|Bal|Balance)\s*:\s*([^\n]+)/i.exec(
    email.rawTextBody,
  );
  const bankReportedBalance = parseStrictNairaAmount(balLineMatch?.[1]);

  const parseIssues: string[] = [];
  if (!isNonTransactionNotice && !isFailedAttempt) {
    if (!accountMask) parseIssues.push("Missing account mask");
    if (!direction) parseIssues.push("Missing or ambiguous transaction direction");
    if (amount === null) parseIssues.push("Missing or unreadable NGN amount");
    if (!reference) parseIssues.push("Missing transaction reference");
    if (!transactionTimeUtc) parseIssues.push("Missing or unreadable transaction timestamp");
  }

  return {
    bankName,
    senderDomain,
    accountMask,
    direction,
    amount,
    currency,
    reference,
    counterparty,
    narration,
    transactionTimeUtc,
    bankReportedBalance,
    isFailedAttempt,
    isNonTransactionNotice,
    isForwardOrResend,
    parseIssues,
  };
}
