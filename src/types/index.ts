export type UserRole = "OPERATOR" | "ADMIN";

export type BusinessCategory =
  | "Sales & Receivables"
  | "Export Proceeds"
  | "Supplier & Inventory"
  | "Logistics & Freight"
  | "Payroll & Operations"
  | "Loan & Financing"
  | "Tax & Statutory"
  | "Inter-Account / Capital"
  | "General Treasury";

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  fullName: string;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  message?: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ParsedRawEmailInput {
  messageId: string | null;
  fromAddress: string;
  toAddress: string | null;
  subject: string;
  rawDateHeader: string;
  sentAtUtc: Date;
  mimeType: string;
  rawTextBody: string;
  rawHtmlBody: string | null;
  rawHeaders: string | null;
}

export interface ExtractedAlertFields {
  bankName: string | null;
  senderDomain: string | null;
  accountMask: string | null;
  direction: "CREDIT" | "DEBIT" | null;
  amount: number | null;
  currency: string | null;
  reference: string | null;
  counterparty: string | null;
  narration: string | null;
  transactionTimeUtc: Date | null;
  bankReportedBalance: number | null;
  isFailedAttempt: boolean;
  isNonTransactionNotice: boolean;
  isForwardOrResend: boolean;
  parseIssues: string[];
}

export interface IntelligenceCitation {
  transactionId: string;
  accountId: string;
  accountName: string;
  reference: string;
  direction: "CREDIT" | "DEBIT";
  amount: string;
  timestampWat: string;
}

export interface GeminiGenerateResult {
  text: string;
  model: string;
  keyIndexUsed: number;
}

export interface TriggeredRiskAlertEmail {
  accountName: string;
  accountMask: string;
  ruleType: "LOW_LIQUIDITY" | "LARGE_OUTGOING_TRANSFER";
  message: string;
  reference: string;
  triggeredAt: Date;
}
