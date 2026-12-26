import {
  AUDIT_ACTION,
  CURRENCY,
  ENTITY_TYPE,
  EXCEPTION_STATUS,
} from "../../../config/constants/index.js";
import { extractBankAlertFields } from "../../../lib/bankAlertExtractor.js";
import { BusinessRuleError, NotFoundError } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { toDecimalString } from "../../../utils/calculations.js";
import { formatUtcToWat } from "../../../utils/timezone.js";
import { recordAuditLog } from "../../audit/services/audit.service.js";
import {
  notifyTriggeredRiskAlerts,
  recomputeAccountLedgerAndAlerts,
} from "../../transactions/services/ledger.service.js";
import type { ExceptionRecordDto } from "../dto/exceptions.dto.js";

function mapException(row: {
  id: string;
  rawEmailId: string;
  batchId: string;
  category: string;
  status: string;
  reason: string;
  extractedPartialJson: unknown;
  resolutionNote: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  rawEmail: {
    messageId: string | null;
    fromAddress: string;
    subject: string;
    sentAtUtc: Date;
    mimeType: string;
    rawTextBody: string;
    rawHtmlBody: string | null;
  };
}): ExceptionRecordDto {
  return {
    id: row.id,
    rawEmailId: row.rawEmailId,
    batchId: row.batchId,
    category: row.category,
    status: row.status,
    reason: row.reason,
    extractedPartialJson: row.extractedPartialJson,
    resolutionNote: row.resolutionNote,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    email: {
      messageId: row.rawEmail.messageId,
      fromAddress: row.rawEmail.fromAddress,
      subject: row.rawEmail.subject,
      sentAtWat: formatUtcToWat(row.rawEmail.sentAtUtc),
      mimeType: row.rawEmail.mimeType,
      rawTextBody: row.rawEmail.rawTextBody,
      rawHtmlBody: row.rawEmail.rawHtmlBody,
    },
  };
}

export async function listExceptions(filters: {
  category?:
    | "DUPLICATE_OR_RESEND"
    | "FAILED_ATTEMPT"
    | "INCOMPLETE_OR_UNREADABLE"
    | "UNMAPPED_ACCOUNT"
    | "NON_TRANSACTION_NOTICE";
  status?: "OPEN" | "RESOLVED" | "DISMISSED";
}): Promise<ExceptionRecordDto[]> {
  const rows = await prisma.exceptionRecord.findMany({
    where: {
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    },
    orderBy: { createdAt: "desc" },
    include: { rawEmail: true },
  });

  return rows.map(mapException);
}

export async function dismissException(
  id: string,
  note: string | undefined,
  actor: { id: string; email: string },
): Promise<ExceptionRecordDto> {
  const existing = await prisma.exceptionRecord.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Exception record not found");

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.exceptionRecord.update({
      where: { id },
      data: {
        status: EXCEPTION_STATUS.DISMISSED,
        resolutionNote: note ?? "Confirmed excluded from ledger",
        resolvedAt: new Date(),
      },
      include: { rawEmail: true },
    });

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: AUDIT_ACTION.EXCEPTION_DISMISSED,
      entityType: ENTITY_TYPE.EXCEPTION_RECORD,
      entityId: id,
    });

    return row;
  });

  return mapException(updated);
}

export async function bulkDismissExceptions(
  ids: string[],
  note: string | undefined,
  actor: { id: string; email: string },
): Promise<{ dismissedCount: number }> {
  const uniqueIds = [...new Set(ids)];

  const dismissedCount = await prisma.$transaction(async (tx) => {
    const result = await tx.exceptionRecord.updateMany({
      where: {
        id: { in: uniqueIds },
        status: EXCEPTION_STATUS.OPEN,
      },
      data: {
        status: EXCEPTION_STATUS.DISMISSED,
        resolutionNote: note ?? "Bulk confirmed excluded from ledger",
        resolvedAt: new Date(),
      },
    });

    if (result.count > 0) {
      await recordAuditLog(tx, {
        actorId: actor.id,
        actorEmail: actor.email,
        action: AUDIT_ACTION.EXCEPTION_DISMISSED,
        entityType: ENTITY_TYPE.EXCEPTION_RECORD,
        entityId: uniqueIds[0],
        metadataJson: { count: result.count, ids: uniqueIds },
      });
    }

    return result.count;
  });

  return { dismissedCount };
}

export async function reprocessUnmappedException(
  id: string,
  accountId: string,
  note: string | undefined,
  actor: { id: string; email: string },
): Promise<ExceptionRecordDto> {
  const existing = await prisma.exceptionRecord.findUnique({
    where: { id },
    include: { rawEmail: true },
  });
  if (!existing) throw new NotFoundError("Exception record not found");

  const targetAccount = await prisma.accountRegistry.findUnique({ where: { id: accountId } });
  if (!targetAccount) throw new NotFoundError("Target account not found");

  const extracted = extractBankAlertFields({
    messageId: existing.rawEmail.messageId,
    fromAddress: existing.rawEmail.fromAddress,
    toAddress: existing.rawEmail.toAddress,
    subject: existing.rawEmail.subject,
    rawDateHeader: existing.rawEmail.rawDateHeader,
    sentAtUtc: existing.rawEmail.sentAtUtc,
    mimeType: existing.rawEmail.mimeType,
    rawTextBody: existing.rawEmail.rawTextBody,
    rawHtmlBody: existing.rawEmail.rawHtmlBody,
    rawHeaders: existing.rawEmail.rawHeaders,
  });

  if (
    extracted.isFailedAttempt ||
    extracted.isNonTransactionNotice ||
    extracted.amount === null ||
    !extracted.direction ||
    !extracted.reference
  ) {
    throw new BusinessRuleError(
      "This quarantined email does not contain complete valid transaction fields and cannot be posted",
    );
  }

  const amount = extracted.amount;
  const direction = extracted.direction;
  const reference = extracted.reference;

  const updated = await prisma.$transaction(async (tx) => {
    await tx.transaction.create({
      data: {
        accountId: targetAccount.id,
        rawEmailId: existing.rawEmailId,
        batchId: existing.batchId,
        reference,
        direction,
        amount: toDecimalString(amount),
        currency: CURRENCY.NGN,
        counterparty: extracted.counterparty ?? "Unspecified Counterparty",
        narration: extracted.narration ?? existing.rawEmail.subject,
        transactionTime: extracted.transactionTimeUtc ?? existing.rawEmail.sentAtUtc,
        bankReportedBalance:
          extracted.bankReportedBalance !== null
            ? toDecimalString(extracted.bankReportedBalance)
            : null,
        estimatedRunningBalance: "0.00",
      },
    });

    const alerts = await recomputeAccountLedgerAndAlerts(tx, targetAccount.id);

    const row = await tx.exceptionRecord.update({
      where: { id },
      data: {
        status: EXCEPTION_STATUS.RESOLVED,
        resolutionNote:
          note ?? `Mapped to ${targetAccount.entityName} (${targetAccount.accountMask}) and posted`,
        resolvedAt: new Date(),
      },
      include: { rawEmail: true },
    });

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: AUDIT_ACTION.EXCEPTION_REPROCESSED,
      entityType: ENTITY_TYPE.EXCEPTION_RECORD,
      entityId: id,
      metadataJson: { targetAccountId: targetAccount.id, reference },
    });

    return { row, alerts };
  });

  await notifyTriggeredRiskAlerts(updated.alerts, actor.email);

  return mapException(updated.row);
}
