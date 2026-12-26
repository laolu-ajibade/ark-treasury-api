export interface TransactionDto {
  id: string;
  accountId: string;
  accountName: string;
  bankName: string;
  accountMask: string;
  accountIsDeleted: boolean;
  rawEmailId: string;
  batchId: string;
  reference: string;
  direction: "CREDIT" | "DEBIT";
  amount: number;
  currency: string;
  counterparty: string;
  narration: string;
  businessCategory: string;
  transactionTimeUtc: string;
  transactionTimeWat: string;
  bankReportedBalance: number | null;
  estimatedRunningBalance: number;
  hasRiskAlert: boolean;
}

export interface SourceEmailDto {
  transactionId: string | null;
  rawEmailId: string;
  batchId: string;
  messageId: string | null;
  fromAddress: string;
  toAddress: string | null;
  subject: string;
  rawDateHeader: string;
  sentAtUtc: string;
  sentAtWat: string;
  mimeType: string;
  rawTextBody: string;
  rawHtmlBody: string | null;
  rawHeaders: string | null;
}

export interface PortfolioSummaryDto {
  totalEstimatedBalance: number;
  totalBankReportedBalance: number | null;
  totalVariance: number | null;
  totalInflows: number;
  totalOutflows: number;
  netCashFlow: number;
  verifiedTransactionCount: number;
  openAlertsCount: number;
  openExceptionsCount: number;
  exceptionBreakdown: Array<{ category: string; count: number }>;
  dailyTrends: Array<{
    dateWat: string;
    inflows: number;
    outflows: number;
    netCashFlow: number;
  }>;
  cashFlowForecast: {
    activeDays: number;
    avgDailyInflow: number;
    avgDailyOutflow: number;
    avgDailyNet: number;
    projected7DayNet: number;
    projected30DayNet: number;
    projected30DayBalance: number;
  };
  adaptiveAnomalies: Array<{
    transactionId: string;
    reference: string;
    accountName: string;
    amount: number;
    baselineAverage: number;
    ratio: number;
    timestampWat: string;
  }>;
  loanRepayments: {
    totalRepaid: number;
    repaymentCount: number;
    latestRepaymentAtWat: string | null;
    items: Array<{
      transactionId: string;
      reference: string;
      accountName: string;
      counterparty: string;
      amount: number;
      direction: "CREDIT" | "DEBIT";
      timestampWat: string;
    }>;
  };
  accounts: Array<{
    id: string;
    entityName: string;
    bankName: string;
    accountMask: string;
    openingBalance: number;
    inflows: number;
    outflows: number;
    estimatedBalance: number;
    bankReportedBalance: number | null;
    variance: number | null;
    liquidityFloor: number;
    headroom: number;
    largeOutgoingThreshold: number;
    openAlertsCount: number;
  }>;
}
