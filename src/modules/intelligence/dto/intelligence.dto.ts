import type { IntelligenceCitation } from "../../../types/index.js";

export interface CounterpartyInsightDto {
  counterparty: string;
  direction: "CREDIT" | "DEBIT";
  totalAmount: number;
  transactionCount: number;
}

export interface IntelligenceSummaryDto {
  generatedAtWat: string;
  totalEstimatedBalance: number;
  totalBankReportedBalance: number | null;
  totalInflows: number;
  totalOutflows: number;
  netCashFlow: number;
  openAlertsCount: number;
  openExceptionsCount: number;
  topInflowCounterparties: CounterpartyInsightDto[];
  topOutflowCounterparties: CounterpartyInsightDto[];
  accountHighlights: Array<{
    accountId: string;
    entityName: string;
    accountMask: string;
    estimatedBalance: number;
    liquidityFloor: number;
    minBalanceObserved: number;
    maxBalanceObserved: number;
    openAlertsCount: number;
  }>;
  narrativeSummary: string;
  sourceMode: "gemini" | "deterministic";
}

export interface IntelligenceAnswerDto {
  question: string;
  answer: string;
  citations: IntelligenceCitation[];
  sourceMode: "gemini" | "deterministic";
}
