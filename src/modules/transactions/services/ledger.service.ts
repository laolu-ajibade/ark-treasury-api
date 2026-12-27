import { Prisma } from "@prisma/client";
import { EmailTemplateNames, getEmailAssetUrls } from "../../../config/constants/email.js";
import { ALERT_SEVERITY, ALERT_STATUS, RISK_RULE_TYPE } from "../../../config/constants/index.js";
import { sendTemplatedEmail } from "../../../lib/email.js";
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
  if (!toEmail) return;

  const { frontendUrl } = getEmailAssetUrls();
  const alertsUrl = `${frontendUrl}/alerts`;

  for (const alert of alerts) {
    const isLowLiquidity = alert.ruleType === RISK_RULE_TYPE.LOW_LIQUIDITY;
    const alertTitle = isLowLiquidity ? "Low liquidity alert" : "Large outgoing transfer alert";
    const ruleLabel = isLowLiquidity ? "Low Liquidity Floor" : "Large Outgoing Transfer";

    await sendTemplatedEmail(
      toEmail,
      `${alertTitle}: ${alert.accountName} (${alert.accountMask})`,
      EmailTemplateNames.RISK_ALERT,
      {
        alertTitle,
        ruleLabel,
        accountName: alert.accountName,
        accountMask: alert.accountMask,
        message: alert.message,
        reference: alert.reference,
        triggeredAtWat: formatUtcToWat(alert.triggeredAt),
        alertsUrl,
      },
    );
  }
}
