import { generateWithGeminiFallback } from "../../../lib/geminiClient.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import type { IntelligenceCitation } from "../../../types/index.js";
import { roundMoney } from "../../../utils/calculations.js";
import { formatUtcToWat } from "../../../utils/timezone.js";
import { getPortfolioSummary } from "../../transactions/services/transactions.service.js";
import type {
  CounterpartyInsightDto,
  IntelligenceAnswerDto,
  IntelligenceSummaryDto,
} from "../dto/intelligence.dto.js";

const SUMMARY_CACHE_TTL_MS = 60_000;
let cachedSummary: { data: IntelligenceSummaryDto; updatedAt: number } | null = null;
let activeSummaryRefreshPromise: Promise<IntelligenceSummaryDto> | null = null;

export function invalidateIntelligenceSummaryCache(): void {
  cachedSummary = null;
}

function formatNgn(amount: number): string {
  const formatted = Math.abs(amount).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `- ₦${formatted}` : `₦${formatted}`;
}

async function computeIntelligenceSummary(): Promise<IntelligenceSummaryDto> {
  const [summary, transactions] = await Promise.all([
    getPortfolioSummary(),
    prisma.transaction.findMany({
      orderBy: [{ transactionTime: "asc" }, { reference: "asc" }],
      include: {
        account: { select: { entityName: true, accountMask: true } },
      },
    }),
  ]);

  const inflowMap = new Map<string, { total: number; count: number }>();
  const outflowMap = new Map<string, { total: number; count: number }>();

  for (const tx of transactions) {
    const amt = Number(tx.amount);
    const targetMap = tx.direction === "CREDIT" ? inflowMap : outflowMap;
    const prev = targetMap.get(tx.counterparty) ?? { total: 0, count: 0 };
    targetMap.set(tx.counterparty, {
      total: roundMoney(prev.total + amt),
      count: prev.count + 1,
    });
  }

  const toSortedList = (
    map: Map<string, { total: number; count: number }>,
    direction: "CREDIT" | "DEBIT",
  ): CounterpartyInsightDto[] =>
    Array.from(map.entries())
      .map(([counterparty, stats]) => ({
        counterparty,
        direction,
        totalAmount: stats.total,
        transactionCount: stats.count,
      }))
      .sort((a, b) => b.totalAmount - a.totalAmount)
      .slice(0, 6);

  const accountHighlights = summary.accounts.map((acc) => {
    const accTx = transactions.filter((t) => t.accountId === acc.id);
    const balances = accTx.map((t) => Number(t.estimatedRunningBalance));
    const minBalanceObserved = balances.length > 0 ? Math.min(...balances) : acc.openingBalance;
    const maxBalanceObserved = balances.length > 0 ? Math.max(...balances) : acc.openingBalance;

    return {
      accountId: acc.id,
      entityName: acc.entityName,
      accountMask: acc.accountMask,
      estimatedBalance: acc.estimatedBalance,
      liquidityFloor: acc.liquidityFloor,
      minBalanceObserved,
      maxBalanceObserved,
      openAlertsCount: acc.openAlertsCount,
    };
  });

  const deterministicNarrative = [
    `Across ${summary.accounts.length} monitored accounts (${summary.verifiedTransactionCount} verified transactions), total estimated liquidity stands at ${formatNgn(summary.totalEstimatedBalance)} with ${formatNgn(summary.totalInflows)} in inflows and ${formatNgn(summary.totalOutflows)} in outflows (net ${formatNgn(summary.netCashFlow)}).`,
    summary.openAlertsCount > 0 || summary.openExceptionsCount > 0
      ? `There are currently ${summary.openAlertsCount} open risk alerts and ${summary.openExceptionsCount} quarantined exceptions excluded from posted balances.`
      : "No open risk alerts or unresolved quarantine exceptions are active.",
  ].join(" ");

  return {
    generatedAtWat: formatUtcToWat(new Date()),
    totalEstimatedBalance: summary.totalEstimatedBalance,
    totalBankReportedBalance: summary.totalBankReportedBalance,
    totalInflows: summary.totalInflows,
    totalOutflows: summary.totalOutflows,
    netCashFlow: summary.netCashFlow,
    openAlertsCount: summary.openAlertsCount,
    openExceptionsCount: summary.openExceptionsCount,
    topInflowCounterparties: toSortedList(inflowMap, "CREDIT"),
    topOutflowCounterparties: toSortedList(outflowMap, "DEBIT"),
    accountHighlights,
    narrativeSummary: deterministicNarrative,
    sourceMode: "deterministic",
  };
}

async function refreshIntelligenceSummarySingleFlight(): Promise<IntelligenceSummaryDto> {
  if (activeSummaryRefreshPromise) {
    return activeSummaryRefreshPromise;
  }

  activeSummaryRefreshPromise = (async () => {
    try {
      const data = await computeIntelligenceSummary();
      cachedSummary = { data, updatedAt: Date.now() };
      return data;
    } finally {
      activeSummaryRefreshPromise = null;
    }
  })();

  return activeSummaryRefreshPromise;
}

export async function getIntelligenceSummary(
  forceRefresh = false,
): Promise<IntelligenceSummaryDto> {
  const now = Date.now();
  const isFresh = cachedSummary !== null && now - cachedSummary.updatedAt < SUMMARY_CACHE_TTL_MS;

  if (cachedSummary && !forceRefresh) {
    if (!isFresh) {
      void refreshIntelligenceSummarySingleFlight().catch(() => {});
    }
    return cachedSummary.data;
  }

  try {
    return await refreshIntelligenceSummarySingleFlight();
  } catch (err: unknown) {
    if (cachedSummary) {
      return cachedSummary.data;
    }
    throw err;
  }
}

const IDENTITY_PROMPT_REGEX = /^(who\s+are\s+you|what\s+can\s+you\s+do)[\s!.,?]*$/i;

const GREETING_START_REGEX =
  /^(hi+|hello+|hey+|good\s+(morning|afternoon|evening)|howdy|greetings|yo|sup|thanks|thank\s+you)\b/i;

const TREASURY_QUERY_HINT_REGEX =
  /\b(balance|liquidity|inflow|outflow|cash|alert|risk|quarantine|exception|account|transaction|transfer|debit|credit|horizon|alpha|txn\d+|hb\d+|floor|threshold|counterpart|summar|report|how\s+much|what|who|why|which|where|when|paid|pay|money|naira|ngn|bank|company|entity|amount|total|show|list|tell|explain|find|check)\b/i;

function isConversationalGreeting(question: string): boolean {
  const trimmed = question.trim();
  if (IDENTITY_PROMPT_REGEX.test(trimmed)) return true;
  if (!GREETING_START_REGEX.test(trimmed)) return false;
  if (TREASURY_QUERY_HINT_REGEX.test(trimmed)) return false;
  return trimmed.split(/\s+/).length <= 6;
}

export async function askIntelligence(params: {
  question: string;
  accountId?: string;
}): Promise<IntelligenceAnswerDto> {
  const trimmedQuestion = params.question.trim();
  if (isConversationalGreeting(trimmedQuestion)) {
    const isThanks = /^(thanks|thank\s+you)/i.test(trimmedQuestion);
    return {
      question: params.question,
      answer: isThanks
        ? "You're welcome! Let me know if you'd like to check any account balances, cash flows, risk alerts, or transaction references."
        : "Hello! I'm Franca, your Ark Treasury assistant. Ask me about verified account balances, cash inflows and outflows, liquidity floor breaches, risk alerts, or specific transaction references.",
      citations: [],
      sourceMode: "deterministic",
    };
  }

  const [summary, transactions, alerts] = await Promise.all([
    getPortfolioSummary(),
    prisma.transaction.findMany({
      where: params.accountId ? { accountId: params.accountId } : undefined,
      orderBy: [{ transactionTime: "desc" }, { reference: "desc" }],
      include: {
        account: { select: { id: true, entityName: true, accountMask: true } },
      },
    }),
    prisma.riskAlert.findMany({
      where: params.accountId ? { accountId: params.accountId } : undefined,
      orderBy: { triggeredAt: "desc" },
      take: 15,
      include: {
        account: { select: { entityName: true, accountMask: true } },
        transaction: { select: { reference: true } },
      },
    }),
  ]);

  const keywords = params.question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const scored = transactions.map((tx) => {
    const haystack =
      `${tx.reference} ${tx.counterparty} ${tx.narration} ${tx.account.entityName} ${tx.direction}`.toLowerCase();
    let score = 0;
    for (const kw of keywords) {
      if (haystack.includes(kw)) score += 2;
    }
    if (tx.direction === "DEBIT" && Number(tx.amount) >= 3_000_000) score += 1;
    return { tx, score };
  });

  scored.sort(
    (a, b) => b.score - a.score || b.tx.transactionTime.getTime() - a.tx.transactionTime.getTime(),
  );
  const topTransactions = scored.slice(0, 12).map((s) => s.tx);

  const citations: IntelligenceCitation[] = topTransactions.slice(0, 6).map((tx) => ({
    transactionId: tx.id,
    accountId: tx.account.id,
    accountName: `${tx.account.entityName} (${tx.account.accountMask})`,
    reference: tx.reference,
    direction: tx.direction,
    amount: formatNgn(Number(tx.amount)),
    timestampWat: formatUtcToWat(tx.transactionTime),
  }));

  const contextLines = [
    `PORTFOLIO SUMMARY: Estimated=${formatNgn(summary.totalEstimatedBalance)}, BankReported=${summary.totalBankReportedBalance !== null ? formatNgn(summary.totalBankReportedBalance) : "N/A"}, Inflows=${formatNgn(summary.totalInflows)}, Outflows=${formatNgn(summary.totalOutflows)}, OpenAlerts=${summary.openAlertsCount}, OpenQuarantineExceptions=${summary.openExceptionsCount}`,
    "ACCOUNTS:",
    ...summary.accounts.map(
      (a) =>
        `- ${a.entityName} (${a.accountMask}): Opening=${formatNgn(a.openingBalance)}, Estimated=${formatNgn(a.estimatedBalance)}, BankReported=${a.bankReportedBalance !== null ? formatNgn(a.bankReportedBalance) : "N/A"}, Floor=${formatNgn(a.liquidityFloor)}, LargeOutgoingThreshold=${formatNgn(a.largeOutgoingThreshold)}, OpenAlerts=${a.openAlertsCount}`,
    ),
    "ACTIVE/RECENT ALERTS:",
    ...alerts.slice(0, 8).map((a) => `- [${a.status}] ${a.ruleType}: ${a.message}`),
    "VERIFIED MATCHING TRANSACTIONS (cite by Reference):",
    ...topTransactions.map(
      (tx) =>
        `- ${tx.reference} | ${tx.account.entityName} (${tx.account.accountMask}) | ${tx.direction} ${formatNgn(Number(tx.amount))} | ${tx.counterparty} | ${formatUtcToWat(tx.transactionTime)} | RunningEst=${formatNgn(Number(tx.estimatedRunningBalance))}`,
    ),
  ].join("\n");

  const systemInstruction = [
    "You are Franca, Ark Treasury's Financial Intelligence assistant.",
    "Answer ONLY using the verified database facts provided in the context.",
    "NEVER invent amounts, dates, or transactions. Quarantined emails are excluded from posted cash flow.",
    "Always cite exact transaction references (e.g. TXN062, HB064) and WAT timestamps when referencing specific transfers.",
    "Keep your answer concise, factual, and well-structured.",
  ].join(" ");

  try {
    const geminiResult = await generateWithGeminiFallback(
      systemInstruction,
      `QUESTION: ${params.question}\n\nVERIFIED CONTEXT:\n${contextLines}`,
    );

    return {
      question: params.question,
      answer: geminiResult.text,
      citations,
      sourceMode: "gemini",
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Gemini unavailable";
    logger.warn({ reason: msg }, "intelligence_deterministic_fallback");

    const topLines = citations
      .slice(0, 4)
      .map(
        (c) =>
          `• ${c.reference} (${c.accountName}): ${c.direction} ${c.amount} on ${c.timestampWat}`,
      )
      .join("\n");

    const fallbackAnswer = [
      `Based on ${summary.verifiedTransactionCount} verified transactions, total estimated portfolio liquidity is ${formatNgn(summary.totalEstimatedBalance)} (Inflows: ${formatNgn(summary.totalInflows)}, Outflows: ${formatNgn(summary.totalOutflows)}).`,
      summary.openAlertsCount > 0
        ? `There are ${summary.openAlertsCount} open risk alerts and ${summary.openExceptionsCount} quarantined exceptions excluded from posted balances.`
        : `There are ${summary.openExceptionsCount} quarantined exceptions excluded from posted balances.`,
      topLines
        ? `Relevant verified transactions:\n${topLines}`
        : "No matching verified transactions found.",
    ].join("\n\n");

    return {
      question: params.question,
      answer: fallbackAnswer,
      citations,
      sourceMode: "deterministic",
    };
  }
}
