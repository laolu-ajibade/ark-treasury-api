import { Prisma } from "@prisma/client";
import { EmailTemplateNames, getEmailAssetUrls } from "../../../config/constants/email.js";
import { ALERT_SEVERITY, ALERT_STATUS, RISK_RULE_TYPE } from "../../../config/constants/index.js";
import { isValidEmail, sendTemplatedEmail } from "../../../lib/email.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import type { TriggeredRiskAlertEmail } from "../../../types/index.js";
import {
  computeRunningBalances,
  sortTransactionsChronologically,
  toDecimalString,
} from "../../../utils/calculations.js";
import { formatUtcToWat } from "../../../utils/timezone.js";
import { invalidateIntelligenceSummaryCache } from "../../intelligence/services/intelligence.service.js";

export async function recomputeAccountLedgerAndAlerts(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<TriggeredRiskAlertEmail[]> {
  const account = await tx.accountRegistry.findUnique({ where: { id: accountId } });
  if (!account) return [];

  const existingAlerts = await tx.riskAlert.findMany({
    where: { accountId },
    select: { transactionId: true, ruleType: true },
  });
  const existingKeys = new Set(existingAlerts.map((a) => `${a.transactionId}:${a.ruleType}`));
  const newlyTriggered: TriggeredRiskAlertEmail[] = [];

  const transactions = await tx.transaction.findMany({
    where: { accountId },
    select: {
      id: true,
      transactionTime: true,
      reference: true,
      rawEmailId: true,
      direction: true,
      amount: true,
      estimatedRunningBalance: true,
    },
  });

  const sortable = transactions.map((item) => ({
    id: item.id,
    transactionTime: item.transactionTime,
    reference: item.reference,
    rawEmailId: item.rawEmailId,
    direction: item.direction,
    amount: Number(item.amount),
    previousRunning: Number(item.estimatedRunningBalance),
  }));

  const sorted = sortTransactionsChronologically(sortable);
  const openingBalance = Number(account.openingBalance);
  const liquidityFloor = Number(account.liquidityFloor);
  const largeOutgoingThreshold = Number(account.largeOutgoingThreshold);

  const computed = computeRunningBalances(openingBalance, sorted);

  const balanceUpdates: Array<{ id: string; balance: string }> = [];
  const newAlertRows: Prisma.RiskAlertCreateManyInput[] = [];
  const existingAlertUpdates: Array<{
    transactionId: string;
    ruleType: string;
    thresholdValue: string;
    observedValue: string;
    message: string;
  }> = [];

  for (const row of computed) {
    if (Math.abs(row.estimatedRunningBalance - row.previousRunning) > 0.001) {
      balanceUpdates.push({
        id: row.id,
        balance: toDecimalString(row.estimatedRunningBalance),
      });
    }

    if (row.estimatedRunningBalance < liquidityFloor) {
      const formattedBalance =
        row.estimatedRunningBalance < 0
          ? `- ₦${Math.abs(row.estimatedRunningBalance).toLocaleString("en-NG")}`
          : `₦${row.estimatedRunningBalance.toLocaleString("en-NG")}`;
      const lowLiquidityMessage = `${account.entityName} (${account.accountMask}) estimated balance dropped to ${formattedBalance} below floor ₦${liquidityFloor.toLocaleString("en-NG")} (${row.reference}).`;
      const key = `${row.id}:${RISK_RULE_TYPE.LOW_LIQUIDITY}`;

      if (existingKeys.has(key)) {
        existingAlertUpdates.push({
          transactionId: row.id,
          ruleType: RISK_RULE_TYPE.LOW_LIQUIDITY,
          thresholdValue: toDecimalString(liquidityFloor),
          observedValue: toDecimalString(row.estimatedRunningBalance),
          message: lowLiquidityMessage,
        });
      } else {
        existingKeys.add(key);
        newAlertRows.push({
          accountId,
          transactionId: row.id,
          ruleType: RISK_RULE_TYPE.LOW_LIQUIDITY,
          severity: ALERT_SEVERITY.CRITICAL,
          status: ALERT_STATUS.OPEN,
          thresholdValue: toDecimalString(liquidityFloor),
          observedValue: toDecimalString(row.estimatedRunningBalance),
          message: lowLiquidityMessage,
          triggeredAt: row.transactionTime,
        });
        newlyTriggered.push({
          accountName: account.entityName,
          accountMask: account.accountMask,
          ruleType: RISK_RULE_TYPE.LOW_LIQUIDITY,
          message: lowLiquidityMessage,
          reference: row.reference,
          triggeredAt: row.transactionTime,
        });
      }
    }

    if (row.direction === "DEBIT" && row.amount > largeOutgoingThreshold) {
      const largeOutgoingMessage = `${account.entityName} (${account.accountMask}) outgoing transfer of ₦${row.amount.toLocaleString("en-NG")} exceeded threshold ₦${largeOutgoingThreshold.toLocaleString("en-NG")} (${row.reference}).`;
      const key = `${row.id}:${RISK_RULE_TYPE.LARGE_OUTGOING_TRANSFER}`;

      if (existingKeys.has(key)) {
        existingAlertUpdates.push({
          transactionId: row.id,
          ruleType: RISK_RULE_TYPE.LARGE_OUTGOING_TRANSFER,
          thresholdValue: toDecimalString(largeOutgoingThreshold),
          observedValue: toDecimalString(row.amount),
          message: largeOutgoingMessage,
        });
      } else {
        existingKeys.add(key);
        newAlertRows.push({
          accountId,
          transactionId: row.id,
          ruleType: RISK_RULE_TYPE.LARGE_OUTGOING_TRANSFER,
          severity: ALERT_SEVERITY.WARNING,
          status: ALERT_STATUS.OPEN,
          thresholdValue: toDecimalString(largeOutgoingThreshold),
          observedValue: toDecimalString(row.amount),
          message: largeOutgoingMessage,
          triggeredAt: row.transactionTime,
        });
        newlyTriggered.push({
          accountName: account.entityName,
          accountMask: account.accountMask,
          ruleType: RISK_RULE_TYPE.LARGE_OUTGOING_TRANSFER,
          message: largeOutgoingMessage,
          reference: row.reference,
          triggeredAt: row.transactionTime,
        });
      }
    }
  }

  if (balanceUpdates.length > 0) {
    const values = Prisma.join(balanceUpdates.map((u) => Prisma.sql`(${u.id}, ${u.balance})`));
    await tx.$executeRaw`
      UPDATE "ark_treasury"."Transaction" AS t
      SET "estimatedRunningBalance" = v.bal::decimal
      FROM (VALUES ${values}) AS v(id, bal)
      WHERE t.id = v.id
    `;
  }

  if (newAlertRows.length > 0) {
    await tx.riskAlert.createMany({ data: newAlertRows, skipDuplicates: true });
  }

  for (const upd of existingAlertUpdates) {
    await tx.riskAlert.updateMany({
      where: {
        accountId,
        transactionId: upd.transactionId,
        ruleType: upd.ruleType as "LOW_LIQUIDITY" | "LARGE_OUTGOING_TRANSFER",
      },
      data: {
        thresholdValue: upd.thresholdValue,
        observedValue: upd.observedValue,
        message: upd.message,
      },
    });
  }

  invalidateIntelligenceSummaryCache();
  return newlyTriggered;
}

export async function notifyTriggeredRiskAlerts(
  alerts: TriggeredRiskAlertEmail[],
  recipientEmail?: string | null,
): Promise<void> {
  if (alerts.length === 0) return;

  let toEmail = recipientEmail?.trim() || null;
  if (!toEmail) {
    const operator = await prisma.user.findFirst({
      orderBy: { createdAt: "asc" },
      select: { email: true },
    });
    toEmail = operator?.email ?? null;
  }
  if (!toEmail || !isValidEmail(toEmail)) {
    logger.warn({ to: toEmail }, "risk_alert_email_skipped_invalid_recipient");
    return;
  }

  const { frontendUrl } = getEmailAssetUrls();
  const alertsUrl = `${frontendUrl}/alerts`;

  // Group all triggered alerts in this import by account and send ONE summary email per import.
  const byAccount = new Map<
    string,
    {
      accountLabel: string;
      totalAlerts: number;
      lowLiquidityCount: number;
      largeOutgoingCount: number;
      latestMessage: string;
      latestReference: string;
      latestTriggeredAt: Date;
    }
  >();

  for (const alert of alerts) {
    const key = `${alert.accountName}:${alert.accountMask}`;
    const existing = byAccount.get(key);
    const isLowLiquidity = alert.ruleType === RISK_RULE_TYPE.LOW_LIQUIDITY;

    if (!existing) {
      byAccount.set(key, {
        accountLabel: `${alert.accountName} (${alert.accountMask})`,
        totalAlerts: 1,
        lowLiquidityCount: isLowLiquidity ? 1 : 0,
        largeOutgoingCount: isLowLiquidity ? 0 : 1,
        latestMessage: alert.message,
        latestReference: alert.reference,
        latestTriggeredAt: alert.triggeredAt,
      });
    } else {
      existing.totalAlerts += 1;
      if (isLowLiquidity) {
        existing.lowLiquidityCount += 1;
      } else {
        existing.largeOutgoingCount += 1;
      }
      if (alert.triggeredAt >= existing.latestTriggeredAt) {
        existing.latestMessage = alert.message;
        existing.latestReference = alert.reference;
        existing.latestTriggeredAt = alert.triggeredAt;
      }
    }
  }

  const accountSummaries = Array.from(byAccount.values()).map((item) => ({
    accountLabel: item.accountLabel,
    totalAlerts: item.totalAlerts,
    lowLiquidityCount: item.lowLiquidityCount,
    largeOutgoingCount: item.largeOutgoingCount,
    latestMessage: item.latestMessage,
    latestReference: item.latestReference,
    latestTriggeredAtWat: formatUtcToWat(item.latestTriggeredAt),
  }));

  const accountCount = accountSummaries.length;
  const alertCount = alerts.length;
  const subject = `Ark Treasury Risk Alert Summary: ${alertCount} alert${alertCount === 1 ? "" : "s"} across ${accountCount} account${accountCount === 1 ? "" : "s"}`;

  await sendTemplatedEmail(toEmail, subject, EmailTemplateNames.RISK_ALERT, {
    alertTitle: "Risk Alert Summary — Import Batch",
    message: `${alertCount} risk alert${alertCount === 1 ? "" : "s"} triggered across ${accountCount} monitored account${accountCount === 1 ? "" : "s"} during this import.`,
    accountSummaries,
    alertsUrl,
  });
}
