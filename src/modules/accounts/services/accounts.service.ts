import { randomInt } from "node:crypto";
import { AUDIT_ACTION, CURRENCY, ENTITY_TYPE } from "../../../config/constants/index.js";
import { ConflictError, NotFoundError } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { roundMoney, toDecimalString } from "../../../utils/calculations.js";
import { recordAuditLog } from "../../audit/services/audit.service.js";
import { invalidateIntelligenceSummaryCache } from "../../intelligence/services/intelligence.service.js";
import {
  notifyTriggeredRiskAlerts,
  recomputeAccountLedgerAndAlerts,
} from "../../transactions/services/ledger.service.js";
import type { AccountDto } from "../dto/accounts.dto.js";
import type { CreateAccountInput, UpdateAccountInput } from "../schema/accounts.schema.js";

export async function listAccounts(): Promise<AccountDto[]> {
  const accounts = await prisma.accountRegistry.findMany({
    where: { deletedAt: null },
    orderBy: { entityName: "asc" },
    include: {
      transactions: {
        orderBy: [{ transactionTime: "desc" }, { reference: "desc" }],
        select: {
          estimatedRunningBalance: true,
          bankReportedBalance: true,
        },
      },
      _count: {
        select: {
          transactions: true,
          riskAlerts: { where: { status: "OPEN" } },
        },
      },
    },
  });

  return accounts.map((acc) => {
    const opening = Number(acc.openingBalance);
    const latestTx = acc.transactions[0];
    const estimatedBalance = latestTx ? Number(latestTx.estimatedRunningBalance) : opening;
    const latestBankReportedRow = acc.transactions.find((t) => t.bankReportedBalance !== null);
    const bankReportedBalance = latestBankReportedRow
      ? Number(latestBankReportedRow.bankReportedBalance)
      : null;
    const variance =
      bankReportedBalance !== null ? roundMoney(estimatedBalance - bankReportedBalance) : null;

    return {
      id: acc.id,
      entityName: acc.entityName,
      bankName: acc.bankName,
      senderDomains: acc.senderDomains,
      accountMask: acc.accountMask,
      aliases: acc.aliases,
      currency: acc.currency,
      openingBalance: opening,
      openingBalanceAsOf: acc.openingBalanceAsOf.toISOString(),
      liquidityFloor: Number(acc.liquidityFloor),
      largeOutgoingThreshold: Number(acc.largeOutgoingThreshold),
      estimatedBalance,
      bankReportedBalance,
      variance,
      transactionCount: acc._count.transactions,
      openAlertsCount: acc._count.riskAlerts,
    };
  });
}

export async function createAccount(
  input: CreateAccountInput,
  actor: { id: string; email: string },
): Promise<AccountDto> {
  const existing = await prisma.accountRegistry.findUnique({
    where: {
      bankName_accountMask: {
        bankName: input.bankName,
        accountMask: input.accountMask,
      },
    },
  });

  if (existing) {
    throw new ConflictError("An account with this bank and mask already exists");
  }

  const created = await prisma.$transaction(async (tx) => {
    const account = await tx.accountRegistry.create({
      data: {
        entityName: input.entityName,
        bankName: input.bankName,
        senderDomains: input.senderDomains,
        accountMask: input.accountMask,
        aliases: input.aliases.length > 0 ? input.aliases : [input.accountMask],
        currency: CURRENCY.NGN,
        openingBalance: toDecimalString(input.openingBalance),
        openingBalanceAsOf: input.openingBalanceAsOf
          ? new Date(input.openingBalanceAsOf)
          : new Date("2026-12-21T00:00:00+01:00"),
        liquidityFloor: toDecimalString(input.liquidityFloor),
        largeOutgoingThreshold: toDecimalString(input.largeOutgoingThreshold),
      },
    });

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: AUDIT_ACTION.ACCOUNT_CREATED,
      entityType: ENTITY_TYPE.ACCOUNT_REGISTRY,
      entityId: account.id,
    });

    return account;
  });

  const all = await listAccounts();
  const match = all.find((a) => a.id === created.id);
  if (!match) throw new NotFoundError("Created account not found");
  return match;
}

export async function updateAccount(
  id: string,
  input: UpdateAccountInput,
  actor: { id: string; email: string },
): Promise<AccountDto> {
  const existing = await prisma.accountRegistry.findUnique({ where: { id } });
  if (!existing) {
    throw new NotFoundError("Account not found");
  }

  const triggeredAlerts = await prisma.$transaction(async (tx) => {
    await tx.accountRegistry.update({
      where: { id },
      data: {
        ...(input.entityName !== undefined ? { entityName: input.entityName } : {}),
        ...(input.bankName !== undefined ? { bankName: input.bankName } : {}),
        ...(input.senderDomains !== undefined ? { senderDomains: input.senderDomains } : {}),
        ...(input.accountMask !== undefined ? { accountMask: input.accountMask } : {}),
        ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
        ...(input.openingBalance !== undefined
          ? { openingBalance: toDecimalString(input.openingBalance) }
          : {}),
        ...(input.openingBalanceAsOf !== undefined
          ? { openingBalanceAsOf: new Date(input.openingBalanceAsOf) }
          : {}),
        ...(input.liquidityFloor !== undefined
          ? { liquidityFloor: toDecimalString(input.liquidityFloor) }
          : {}),
        ...(input.largeOutgoingThreshold !== undefined
          ? { largeOutgoingThreshold: toDecimalString(input.largeOutgoingThreshold) }
          : {}),
      },
    });

    const alerts = await recomputeAccountLedgerAndAlerts(tx, id);

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: AUDIT_ACTION.ACCOUNT_UPDATED,
      entityType: ENTITY_TYPE.ACCOUNT_REGISTRY,
      entityId: id,
    });

    return alerts;
  });

  await notifyTriggeredRiskAlerts(triggeredAlerts, actor.email);

  const all = await listAccounts();
  const updated = all.find((a) => a.id === id);
  if (!updated) throw new NotFoundError("Account not found");
  return updated;
}

export async function deleteAccount(
  id: string,
  deleteRecords: boolean,
  actor: { id: string; email: string },
): Promise<{ deleted: true; mode: "cascade" | "archived"; label?: string }> {
  const existing = await prisma.accountRegistry.findFirst({
    where: { id, deletedAt: null },
  });
  if (!existing) {
    throw new NotFoundError("Account not found");
  }

  const result = await prisma.$transaction(async (tx) => {
    if (deleteRecords) {
      await tx.riskAlert.deleteMany({ where: { accountId: id } });
      const linkedTxs = await tx.transaction.findMany({
        where: { accountId: id },
        select: { rawEmailId: true },
      });
      const rawEmailIds = [...new Set(linkedTxs.map((t) => t.rawEmailId))];
      await tx.transaction.deleteMany({ where: { accountId: id } });

      if (rawEmailIds.length > 0) {
        await tx.rawEmail.deleteMany({
          where: {
            id: { in: rawEmailIds },
            transactions: { none: {} },
            exceptions: { none: {} },
          },
        });
      }

      await tx.accountRegistry.delete({ where: { id } });

      await recordAuditLog(tx, {
        actorId: actor.id,
        actorEmail: actor.email,
        action: AUDIT_ACTION.ACCOUNT_DELETED,
        entityType: ENTITY_TYPE.ACCOUNT_REGISTRY,
        entityId: id,
        metadataJson: { mode: "cascade", entityName: existing.entityName },
      });

      return { deleted: true as const, mode: "cascade" as const };
    }

    let archivedNumber = randomInt(100_000, 1_000_000);
    let candidateMask = `DELETED-${archivedNumber}`;
    while (
      await tx.accountRegistry.findFirst({
        where: { bankName: existing.bankName, accountMask: candidateMask },
        select: { id: true },
      })
    ) {
      archivedNumber = randomInt(100_000, 1_000_000);
      candidateMask = `DELETED-${archivedNumber}`;
    }
    const archivedLabel = `Deleted Account #${archivedNumber}`;

    await tx.accountRegistry.update({
      where: { id },
      data: {
        entityName: archivedLabel,
        accountMask: candidateMask,
        senderDomains: [],
        aliases: [],
        deletedAt: new Date(),
      },
    });

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: AUDIT_ACTION.ACCOUNT_DELETED,
      entityType: ENTITY_TYPE.ACCOUNT_REGISTRY,
      entityId: id,
      metadataJson: {
        mode: "archived",
        previousEntityName: existing.entityName,
        archivedLabel,
      },
    });

    return { deleted: true as const, mode: "archived" as const, label: archivedLabel };
  });

  invalidateIntelligenceSummaryCache();
  return result;
}
