import { NotFoundError } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { roundMoney } from "../../../utils/calculations.js";
import { categorizeBusinessActivity } from "../../../utils/categorizer.js";
import { formatUtcToWat } from "../../../utils/timezone.js";
import type {
  PortfolioSummaryDto,
  SourceEmailDto,
  TransactionDto,
} from "../dto/transactions.dto.js";

export async function getPortfolioSummary(): Promise<PortfolioSummaryDto> {
  const [accounts, transactions, openAlertsCount, exceptions] = await Promise.all([
    prisma.accountRegistry.findMany({
      where: { deletedAt: null },
      orderBy: { entityName: "asc" },
    }),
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

  const trendMap = new Map<string, { inflows: number; outflows: number }>();
  for (const tx of transactions) {
    const dateWat = formatUtcToWat(tx.transactionTime).slice(0, 11);
    const entry = trendMap.get(dateWat) ?? { inflows: 0, outflows: 0 };
    const amt = Number(tx.amount);
    if (tx.direction === "CREDIT") {
      entry.inflows = roundMoney(entry.inflows + amt);
    } else {
      entry.outflows = roundMoney(entry.outflows + amt);
    }
    trendMap.set(dateWat, entry);
  }
  const dailyTrends = Array.from(trendMap.entries())
    .slice(-14)
    .map(([dateWat, vals]) => ({
      dateWat,
      inflows: vals.inflows,
      outflows: vals.outflows,
      netCashFlow: roundMoney(vals.inflows - vals.outflows),
    }));

  const activeDays = Math.max(1, trendMap.size);
  const avgDailyInflow = transactions.length > 0 ? roundMoney(totalInflows / activeDays) : 0;
  const avgDailyOutflow = transactions.length > 0 ? roundMoney(totalOutflows / activeDays) : 0;
  const avgDailyNet = roundMoney(avgDailyInflow - avgDailyOutflow);
  const projected7DayNet = roundMoney(avgDailyNet * 7);
  const projected30DayNet = roundMoney(avgDailyNet * 30);
  const cashFlowForecast = {
    activeDays: trendMap.size,
    avgDailyInflow,
    avgDailyOutflow,
    avgDailyNet,
    projected7DayNet,
    projected30DayNet,
    projected30DayBalance: roundMoney(totalEstimatedBalance + projected30DayNet),
  };

  const accountNameMap = new Map(
    accounts.map((acc) => [acc.id, `${acc.entityName} (${acc.accountMask})`]),
  );

  const adaptiveAnomalies: PortfolioSummaryDto["adaptiveAnomalies"] = [];
  for (const acc of accounts) {
    const debits = transactions
      .filter((t) => t.accountId === acc.id && t.direction === "DEBIT")
      .map((t) => ({ tx: t, amount: Number(t.amount) }));
    if (debits.length < 3) continue;
    const mean = debits.reduce((sum, d) => sum + d.amount, 0) / debits.length;
    const varianceSq = debits.reduce((sum, d) => sum + (d.amount - mean) ** 2, 0) / debits.length;
    const stdDev = Math.sqrt(varianceSq);
    const adaptiveCutoff = mean + 2 * stdDev;

    for (const item of debits) {
      if (mean > 0 && item.amount > adaptiveCutoff && item.amount >= mean * 2) {
        adaptiveAnomalies.push({
          transactionId: item.tx.id,
          reference: item.tx.reference,
          accountName: `${acc.entityName} (${acc.accountMask})`,
          amount: item.amount,
          baselineAverage: roundMoney(mean),
          ratio: Number((item.amount / mean).toFixed(1)),
          timestampWat: formatUtcToWat(item.tx.transactionTime),
        });
      }
    }
  }
  adaptiveAnomalies.sort((a, b) => b.ratio - a.ratio);

  const loanItems = transactions
    .filter(
      (tx) =>
        categorizeBusinessActivity(tx.counterparty, tx.narration, tx.direction) ===
        "Loan & Financing",
    )
    .map((tx) => ({
      transactionId: tx.id,
      reference: tx.reference,
      accountName: accountNameMap.get(tx.accountId) ?? "Archived account",
      counterparty: tx.counterparty,
      amount: Number(tx.amount),
      direction: tx.direction,
      timestampWat: formatUtcToWat(tx.transactionTime),
    }));

  const totalRepaid = roundMoney(
    loanItems
      .filter((item) => item.direction === "DEBIT")
      .reduce((sum, item) => sum + item.amount, 0),
  );
  const loanRepayments = {
    totalRepaid,
    repaymentCount: loanItems.length,
    latestRepaymentAtWat:
      loanItems.length > 0 ? loanItems[loanItems.length - 1].timestampWat : null,
    items: loanItems.slice(-10).reverse(),
  };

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
    dailyTrends,
    cashFlowForecast,
    adaptiveAnomalies: adaptiveAnomalies.slice(0, 8),
    loanRepayments,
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
    accountIsDeleted: Boolean(account.deletedAt),
    rawEmailId: row.rawEmailId,
    batchId: row.batchId,
    reference: row.reference,
    direction: row.direction,
    amount: Number(row.amount),
    currency: row.currency,
    counterparty: row.counterparty,
    narration: row.narration,
    businessCategory: categorizeBusinessActivity(row.counterparty, row.narration, row.direction),
    transactionTimeUtc: row.transactionTime.toISOString(),
    transactionTimeWat: formatUtcToWat(row.transactionTime),
    bankReportedBalance: row.bankReportedBalance !== null ? Number(row.bankReportedBalance) : null,
    estimatedRunningBalance: Number(row.estimatedRunningBalance),
    hasRiskAlert: row._count.riskAlerts > 0,
  }));
}

export async function listAllTransactions(params?: {
  page?: number;
  pageSize?: number;
  direction?: "CREDIT" | "DEBIT";
  accountStatus?: "ACTIVE" | "DELETED";
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  sort?: "asc" | "desc";
}): Promise<{
  items: TransactionDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const page = Math.max(1, params?.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params?.pageSize ?? 50));
  const sort = params?.sort ?? "desc";
  const q = params?.search?.trim();

  const transactionTimeFilter =
    params?.dateFrom || params?.dateTo
      ? {
          transactionTime: {
            ...(params.dateFrom ? { gte: new Date(`${params.dateFrom}T00:00:00+01:00`) } : {}),
            ...(params.dateTo ? { lte: new Date(`${params.dateTo}T23:59:59.999+01:00`) } : {}),
          },
        }
      : {};

  const where = {
    ...(params?.direction ? { direction: params.direction } : {}),
    ...transactionTimeFilter,
    ...(params?.accountStatus === "DELETED"
      ? { account: { deletedAt: { not: null } } }
      : params?.accountStatus === "ACTIVE"
        ? { account: { deletedAt: null } }
        : {}),
    ...(q
      ? {
          OR: [
            { reference: { contains: q, mode: "insensitive" as const } },
            { counterparty: { contains: q, mode: "insensitive" as const } },
            { narration: { contains: q, mode: "insensitive" as const } },
            { account: { entityName: { contains: q, mode: "insensitive" as const } } },
            { account: { accountMask: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where,
      orderBy: [{ transactionTime: sort }, { reference: sort }, { rawEmailId: sort }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        account: {
          select: {
            entityName: true,
            bankName: true,
            accountMask: true,
            deletedAt: true,
          },
        },
        _count: { select: { riskAlerts: true } },
      },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = rows.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    accountName: row.account.entityName,
    bankName: row.account.bankName,
    accountMask: row.account.accountMask,
    accountIsDeleted: Boolean(row.account.deletedAt),
    rawEmailId: row.rawEmailId,
    batchId: row.batchId,
    reference: row.reference,
    direction: row.direction,
    amount: Number(row.amount),
    currency: row.currency,
    counterparty: row.counterparty,
    narration: row.narration,
    businessCategory: categorizeBusinessActivity(row.counterparty, row.narration, row.direction),
    transactionTimeUtc: row.transactionTime.toISOString(),
    transactionTimeWat: formatUtcToWat(row.transactionTime),
    bankReportedBalance: row.bankReportedBalance !== null ? Number(row.bankReportedBalance) : null,
    estimatedRunningBalance: Number(row.estimatedRunningBalance),
    hasRiskAlert: row._count.riskAlerts > 0,
  }));

  return { items, total, page, pageSize, totalPages };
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
