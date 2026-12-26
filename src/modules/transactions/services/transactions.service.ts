import { NotFoundError } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { roundMoney } from "../../../utils/calculations.js";
import { formatUtcToWat } from "../../../utils/timezone.js";
import type {
  PortfolioSummaryDto,
  SourceEmailDto,
  TransactionDto,
} from "../dto/transactions.dto.js";

export async function getPortfolioSummary(): Promise<PortfolioSummaryDto> {
  const [accounts, transactions, openAlertsCount, exceptions] = await Promise.all([
    prisma.accountRegistry.findMany({ orderBy: { entityName: "asc" } }),
    prisma.transaction.findMany({
      orderBy: [{ transactionTime: "asc" }, { reference: "asc" }, { rawEmailId: "asc" }],
    }),
    prisma.riskAlert.count({ where: { status: "OPEN" } }),
    prisma.exceptionRecord.groupBy({
      by: ["category"],
      where: { status: "OPEN" },
      _count: { _all: true },
    }),
  ]);

  const openAlertsByAccount = await prisma.riskAlert.groupBy({
    by: ["accountId"],
    where: { status: "OPEN" },
    _count: { _all: true },
  });
  const alertCountMap = new Map(openAlertsByAccount.map((r) => [r.accountId, r._count._all]));

  let totalEstimatedBalance = 0;
  let totalBankReported = 0;
  let hasAnyBankReported = false;
  let totalInflows = 0;
  let totalOutflows = 0;

  const accountSummaries = accounts.map((acc) => {
    const accTx = transactions.filter((t) => t.accountId === acc.id);
    let inflows = 0;
    let outflows = 0;

    for (const tx of accTx) {
      const amt = Number(tx.amount);
      if (tx.direction === "CREDIT") inflows = roundMoney(inflows + amt);
      else outflows = roundMoney(outflows + amt);
    }

    const opening = Number(acc.openingBalance);
    const latestTx = accTx[accTx.length - 1];
    const estimatedBalance = latestTx ? Number(latestTx.estimatedRunningBalance) : opening;

    let bankReportedBalance: number | null = null;
    for (let i = accTx.length - 1; i >= 0; i--) {
      if (accTx[i].bankReportedBalance !== null) {
        bankReportedBalance = Number(accTx[i].bankReportedBalance);
        break;
      }
    }

    const variance =
      bankReportedBalance !== null ? roundMoney(estimatedBalance - bankReportedBalance) : null;
    const floor = Number(acc.liquidityFloor);

    totalEstimatedBalance = roundMoney(totalEstimatedBalance + estimatedBalance);
    if (bankReportedBalance !== null) {
      totalBankReported = roundMoney(totalBankReported + bankReportedBalance);
      hasAnyBankReported = true;
    }
    totalInflows = roundMoney(totalInflows + inflows);
    totalOutflows = roundMoney(totalOutflows + outflows);

    return {
      id: acc.id,
      entityName: acc.entityName,
      bankName: acc.bankName,
      accountMask: acc.accountMask,
      openingBalance: opening,
      inflows,
      outflows,
      estimatedBalance,
      bankReportedBalance,
      variance,
      liquidityFloor: floor,
      headroom: roundMoney(estimatedBalance - floor),
      largeOutgoingThreshold: Number(acc.largeOutgoingThreshold),
      openAlertsCount: alertCountMap.get(acc.id) ?? 0,
    };
  });

  const openExceptionsCount = exceptions.reduce((sum, item) => sum + item._count._all, 0);

  return {
    totalEstimatedBalance,
    totalBankReportedBalance: hasAnyBankReported ? totalBankReported : null,
    totalVariance: hasAnyBankReported
      ? roundMoney(totalEstimatedBalance - totalBankReported)
      : null,
    totalInflows,
    totalOutflows,
    netCashFlow: roundMoney(totalInflows - totalOutflows),
    verifiedTransactionCount: transactions.length,
    openAlertsCount,
    openExceptionsCount,
    exceptionBreakdown: exceptions.map((e) => ({
      category: e.category,
      count: e._count._all,
    })),
    accounts: accountSummaries,
  };
}

export async function listAccountTransactions(params: {
  accountId: string;
  direction?: "CREDIT" | "DEBIT";
  search?: string;
}): Promise<TransactionDto[]> {
  const account = await prisma.accountRegistry.findUnique({ where: { id: params.accountId } });
  if (!account) {
    throw new NotFoundError("Account not found");
  }

  const rows = await prisma.transaction.findMany({
    where: {
      accountId: params.accountId,
      ...(params.direction ? { direction: params.direction } : {}),
      ...(params.search
        ? {
            OR: [
              { reference: { contains: params.search, mode: "insensitive" } },
              { counterparty: { contains: params.search, mode: "insensitive" } },
              { narration: { contains: params.search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ transactionTime: "asc" }, { reference: "asc" }, { rawEmailId: "asc" }],
    include: {
      _count: { select: { riskAlerts: true } },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    accountName: account.entityName,
    bankName: account.bankName,
    accountMask: account.accountMask,
    rawEmailId: row.rawEmailId,
    batchId: row.batchId,
    reference: row.reference,
    direction: row.direction,
    amount: Number(row.amount),
    currency: row.currency,
    counterparty: row.counterparty,
    narration: row.narration,
    transactionTimeUtc: row.transactionTime.toISOString(),
    transactionTimeWat: formatUtcToWat(row.transactionTime),
    bankReportedBalance: row.bankReportedBalance !== null ? Number(row.bankReportedBalance) : null,
    estimatedRunningBalance: Number(row.estimatedRunningBalance),
    hasRiskAlert: row._count.riskAlerts > 0,
  }));
}

export async function getTransactionSourceEmail(transactionId: string): Promise<SourceEmailDto> {
  const tx = await prisma.transaction.findUnique({
    where: { id: transactionId },
    include: { rawEmail: true },
  });
  if (!tx) {
    throw new NotFoundError("Transaction not found");
  }

  return {
    transactionId: tx.id,
    rawEmailId: tx.rawEmail.id,
    batchId: tx.rawEmail.batchId,
    messageId: tx.rawEmail.messageId,
    fromAddress: tx.rawEmail.fromAddress,
    toAddress: tx.rawEmail.toAddress,
    subject: tx.rawEmail.subject,
    rawDateHeader: tx.rawEmail.rawDateHeader,
    sentAtUtc: tx.rawEmail.sentAtUtc.toISOString(),
    sentAtWat: formatUtcToWat(tx.rawEmail.sentAtUtc),
    mimeType: tx.rawEmail.mimeType,
    rawTextBody: tx.rawEmail.rawTextBody,
    rawHtmlBody: tx.rawEmail.rawHtmlBody,
    rawHeaders: tx.rawEmail.rawHeaders,
  };
}
