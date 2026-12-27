import { randomUUID } from "node:crypto";
import type { AccountRegistry, Prisma } from "@prisma/client";
import {
  AUDIT_ACTION,
  BATCH_STATUS,
  CURRENCY,
  ENTITY_TYPE,
  EXCEPTION_CATEGORY,
  EXCEPTION_STATUS,
  EXPORT_FORMAT,
} from "../../../config/constants/index.js";
import { extractBankAlertFields } from "../../../lib/bankAlertExtractor.js";
import { parseCsvEmails } from "../../../lib/csvParser.js";
import { ValidationError } from "../../../lib/errors.js";
import { logger } from "../../../lib/logger.js";
import { parseMboxEmails } from "../../../lib/mboxParser.js";
import { prisma } from "../../../lib/prisma.js";
import { extractBankAlertFromScreenshot } from "../../../lib/screenshotExtractor.js";
import type { ExtractedAlertFields, ParsedRawEmailInput } from "../../../types/index.js";
import type { TriggeredRiskAlertEmail } from "../../../types/index.js";
import { toDecimalString } from "../../../utils/calculations.js";
import { computeCanonicalEmailHash, sha256 } from "../../../utils/hash.js";
import { recordAuditLog } from "../../audit/services/audit.service.js";
import {
  notifyTriggeredRiskAlerts,
  recomputeAccountLedgerAndAlerts,
} from "../../transactions/services/ledger.service.js";
import type { IngestionBatchDto } from "../dto/ingestion.dto.js";

function matchAccountRegistry(
  accounts: AccountRegistry[],
  extracted: ExtractedAlertFields,
): AccountRegistry | null {
  if (!extracted.accountMask) return null;
  const normalizedMask = extracted.accountMask.toLowerCase();
  const digits = normalizedMask.replace(/\D/g, "");

  for (const account of accounts) {
    const maskMatches =
      account.accountMask.toLowerCase() === normalizedMask ||
      account.aliases.some((alias) => {
        const cleanAlias = alias.toLowerCase();
        return cleanAlias === normalizedMask || (digits.length > 0 && cleanAlias.endsWith(digits));
      });

    if (!maskMatches) continue;

    const senderMatches =
      (extracted.senderDomain &&
        account.senderDomains.some((d) => extracted.senderDomain?.includes(d.toLowerCase()))) ||
      (extracted.bankName && account.bankName.toLowerCase() === extracted.bankName.toLowerCase());

    if (senderMatches) {
      return account;
    }
  }

  return null;
}

function detectImageMimeType(lowerName: string): string | null {
  if (lowerName.endsWith(".png")) return "image/png";
  if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) return "image/jpeg";
  if (lowerName.endsWith(".webp")) return "image/webp";
  return null;
}

export async function ingestEmailExport(params: {
  filename: string;
  contentBuffer: Buffer;
  actor: { id: string; email: string } | null;
}): Promise<IngestionBatchDto> {
  const lowerName = params.filename.toLowerCase();
  const imageMimeType = detectImageMimeType(lowerName);
  const format = lowerName.endsWith(".mbox")
    ? EXPORT_FORMAT.MBOX
    : lowerName.endsWith(".csv")
      ? EXPORT_FORMAT.CSV
      : imageMimeType
        ? EXPORT_FORMAT.IMAGE
        : null;

  if (!format) {
    throw new ValidationError(
      "Only .mbox, .csv, or screenshot (.png, .jpg, .jpeg, .webp) files are supported",
    );
  }

  const fileHash = sha256(params.contentBuffer);
  const preExtractedByHash = new Map<string, ExtractedAlertFields>();
  let parsedEmails: ParsedRawEmailInput[] = [];

  if (format === EXPORT_FORMAT.IMAGE && imageMimeType) {
    const { extracted, extractedText } = await extractBankAlertFromScreenshot({
      buffer: params.contentBuffer,
      mimeType: imageMimeType,
    });
    const now = new Date();
    preExtractedByHash.set(fileHash, extracted);
    parsedEmails = [
      {
        messageId: null,
        fromAddress: extracted.senderDomain
          ? `screenshot@${extracted.senderDomain}`
          : "screenshot-upload@arktreasury.local",
        toAddress: null,
        subject: `Screenshot Alert — ${params.filename}`,
        rawDateHeader: now.toUTCString(),
        sentAtUtc: extracted.transactionTimeUtc ?? now,
        mimeType: imageMimeType,
        rawTextBody: extractedText,
        rawHtmlBody: `data:${imageMimeType};base64,${params.contentBuffer.toString("base64")}`,
        rawHeaders: null,
      },
    ];
  } else {
    const contentString = params.contentBuffer.toString("utf-8");
    parsedEmails =
      format === EXPORT_FORMAT.MBOX
        ? parseMboxEmails(contentString)
        : parseCsvEmails(contentString);
  }

  if (parsedEmails.length === 0) {
    throw new ValidationError("No email or alert records could be parsed from the uploaded file");
  }

  const batch = await prisma.ingestionBatch.create({
    data: {
      filename: params.filename,
      fileHash,
      format,
      status: BATCH_STATUS.PROCESSING,
      totalEmails: parsedEmails.length,
      uploadedById: params.actor?.id ?? null,
    },
  });

  let postedCount = 0;
  let quarantinedCount = 0;
  let skippedDuplicateCount = 0;

  const triggeredAlerts: TriggeredRiskAlertEmail[] = [];

  try {
    await prisma.$transaction(
      async (tx) => {
        const accounts = await tx.accountRegistry.findMany({
          where: { deletedAt: null },
        });
        const affectedAccountIds = new Set<string>();

        const emailItems = parsedEmails.map((email) => ({
          email,
          contentHash: email.mimeType.startsWith("image/")
            ? fileHash
            : computeCanonicalEmailHash({
                messageId: email.messageId,
                fromAddress: email.fromAddress,
                subject: email.subject,
                sentAtUtc: email.sentAtUtc,
                rawTextBody: email.rawTextBody,
              }),
        }));

        const allHashes = Array.from(new Set(emailItems.map((item) => item.contentHash)));
        const allMessageIds = Array.from(
          new Set(
            emailItems
              .map((item) => item.email.messageId)
              .filter((id): id is string => Boolean(id)),
          ),
        );

        const [existingHashRows, existingMsgRows, existingTxRows] = await Promise.all([
          allHashes.length > 0
            ? tx.rawEmail.findMany({
                where: { contentHash: { in: allHashes } },
                select: { contentHash: true },
              })
            : [],
          allMessageIds.length > 0
            ? tx.rawEmail.findMany({
                where: { messageId: { in: allMessageIds } },
                select: { messageId: true },
              })
            : [],
          accounts.length > 0
            ? tx.transaction.findMany({
                where: { accountId: { in: accounts.map((a) => a.id) } },
                select: { accountId: true, reference: true },
              })
            : [],
        ]);

        const existingHashes = new Set(existingHashRows.map((r) => r.contentHash));
        const existingMessageIds = new Set(
          existingMsgRows.map((r) => r.messageId).filter((id): id is string => Boolean(id)),
        );
        const existingTxKeys = new Set(existingTxRows.map((t) => `${t.accountId}::${t.reference}`));

        const rawEmailRows: Prisma.RawEmailCreateManyInput[] = [];
        const exceptionRows: Prisma.ExceptionRecordCreateManyInput[] = [];
        const transactionRows: Prisma.TransactionCreateManyInput[] = [];

        for (const { email, contentHash } of emailItems) {
          if (existingHashes.has(contentHash)) {
            skippedDuplicateCount++;
            continue;
          }

          if (email.messageId && existingMessageIds.has(email.messageId)) {
            skippedDuplicateCount++;
            continue;
          }

          existingHashes.add(contentHash);
          if (email.messageId) {
            existingMessageIds.add(email.messageId);
          }

          const rawEmailId = randomUUID();
          rawEmailRows.push({
            id: rawEmailId,
            batchId: batch.id,
            messageId: email.messageId,
            contentHash,
            fromAddress: email.fromAddress,
            toAddress: email.toAddress,
            subject: email.subject,
            rawDateHeader: email.rawDateHeader,
            sentAtUtc: email.sentAtUtc,
            mimeType: email.mimeType,
            rawTextBody: email.rawTextBody,
            rawHtmlBody: email.rawHtmlBody,
            rawHeaders: email.rawHeaders,
          });

          const extracted = preExtractedByHash.get(contentHash) ?? extractBankAlertFields(email);
          const partialJson = extracted as unknown as Prisma.InputJsonValue;

          if (extracted.isNonTransactionNotice) {
            exceptionRows.push({
              rawEmailId,
              batchId: batch.id,
              category: EXCEPTION_CATEGORY.NON_TRANSACTION_NOTICE,
              status: EXCEPTION_STATUS.OPEN,
              reason: "Non-transaction service or maintenance notice",
              extractedPartialJson: partialJson,
            });
            quarantinedCount++;
            continue;
          }

          if (extracted.isFailedAttempt) {
            exceptionRows.push({
              rawEmailId,
              batchId: batch.id,
              category: EXCEPTION_CATEGORY.FAILED_ATTEMPT,
              status: EXCEPTION_STATUS.OPEN,
              reason: "Unsuccessful or failed transaction attempt; excluded from balance",
              extractedPartialJson: partialJson,
            });
            quarantinedCount++;
            continue;
          }

          if (extracted.isForwardOrResend) {
            exceptionRows.push({
              rawEmailId,
              batchId: batch.id,
              category: EXCEPTION_CATEGORY.DUPLICATE_OR_RESEND,
              status: EXCEPTION_STATUS.OPEN,
              reason: "Forwarded or resent alert email; quarantined to prevent double-counting",
              extractedPartialJson: partialJson,
            });
            quarantinedCount++;
            continue;
          }

          if (extracted.parseIssues.length > 0) {
            exceptionRows.push({
              rawEmailId,
              batchId: batch.id,
              category: EXCEPTION_CATEGORY.INCOMPLETE_OR_UNREADABLE,
              status: EXCEPTION_STATUS.OPEN,
              reason: extracted.parseIssues.join("; "),
              extractedPartialJson: partialJson,
            });
            quarantinedCount++;
            continue;
          }

          const matchedAccount = matchAccountRegistry(accounts, extracted);
          if (!matchedAccount) {
            exceptionRows.push({
              rawEmailId,
              batchId: batch.id,
              category: EXCEPTION_CATEGORY.UNMAPPED_ACCOUNT,
              status: EXCEPTION_STATUS.OPEN,
              reason: `Unmapped account (${extracted.bankName ?? "Unknown bank"} ${extracted.accountMask ?? "unknown mask"})`,
              extractedPartialJson: partialJson,
            });
            quarantinedCount++;
            continue;
          }

          const reference = extracted.reference ?? "";
          const direction = extracted.direction ?? "DEBIT";
          const amount = extracted.amount ?? 0;
          const transactionTime = extracted.transactionTimeUtc ?? email.sentAtUtc;
          const txKey = `${matchedAccount.id}::${reference}`;

          if (existingTxKeys.has(txKey)) {
            exceptionRows.push({
              rawEmailId,
              batchId: batch.id,
              category: EXCEPTION_CATEGORY.DUPLICATE_OR_RESEND,
              status: EXCEPTION_STATUS.OPEN,
              reason: `Duplicate transaction reference ${reference} for ${matchedAccount.entityName}`,
              extractedPartialJson: partialJson,
            });
            quarantinedCount++;
            continue;
          }

          existingTxKeys.add(txKey);

          transactionRows.push({
            accountId: matchedAccount.id,
            rawEmailId,
            batchId: batch.id,
            reference,
            direction,
            amount: toDecimalString(amount),
            currency: CURRENCY.NGN,
            counterparty: extracted.counterparty ?? "Unspecified Counterparty",
            narration: extracted.narration ?? email.subject,
            transactionTime,
            bankReportedBalance:
              extracted.bankReportedBalance !== null
                ? toDecimalString(extracted.bankReportedBalance)
                : null,
            estimatedRunningBalance: "0.00",
          });

          affectedAccountIds.add(matchedAccount.id);
          postedCount++;
        }

        if (rawEmailRows.length > 0) {
          await tx.rawEmail.createMany({ data: rawEmailRows });
        }
        if (exceptionRows.length > 0) {
          await tx.exceptionRecord.createMany({ data: exceptionRows });
        }
        if (transactionRows.length > 0) {
          await tx.transaction.createMany({ data: transactionRows });
        }

        for (const accountId of affectedAccountIds) {
          const alerts = await recomputeAccountLedgerAndAlerts(tx, accountId);
          triggeredAlerts.push(...alerts);
        }

        await tx.ingestionBatch.update({
          where: { id: batch.id },
          data: {
            status: BATCH_STATUS.COMPLETED,
            postedCount,
            quarantinedCount,
            skippedDuplicateCount,
            completedAt: new Date(),
          },
        });

        await recordAuditLog(tx, {
          actorId: params.actor?.id ?? null,
          actorEmail: params.actor?.email ?? null,
          action: AUDIT_ACTION.INGESTION_COMPLETED,
          entityType: ENTITY_TYPE.INGESTION_BATCH,
          entityId: batch.id,
          metadataJson: {
            filename: params.filename,
            format,
            totalEmails: parsedEmails.length,
            postedCount,
            quarantinedCount,
            skippedDuplicateCount,
          },
        });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );

    void notifyTriggeredRiskAlerts(triggeredAlerts, params.actor?.email).catch((err: unknown) => {
      logger.warn(
        { err: err instanceof Error ? err.message : "Email notification failed" },
        "risk_alert_email_dispatch_failed",
      );
    });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : "Ingestion failed";
    await prisma.ingestionBatch.update({
      where: { id: batch.id },
      data: {
        status: BATCH_STATUS.FAILED,
        errorMessage: errMsg,
        completedAt: new Date(),
      },
    });
    logger.error({ batchId: batch.id, err: errMsg }, "ingestion_batch_failed");
    throw error;
  }

  const completed = await prisma.ingestionBatch.findUniqueOrThrow({ where: { id: batch.id } });
  logger.info(
    { batchId: batch.id, postedCount, quarantinedCount, skippedDuplicateCount },
    "ingestion_completed",
  );

  return {
    id: completed.id,
    filename: completed.filename,
    format: completed.format,
    status: completed.status,
    totalEmails: completed.totalEmails,
    postedCount: completed.postedCount,
    quarantinedCount: completed.quarantinedCount,
    skippedDuplicateCount: completed.skippedDuplicateCount,
    errorMessage: completed.errorMessage,
    createdAt: completed.createdAt.toISOString(),
    completedAt: completed.completedAt?.toISOString() ?? null,
  };
}

export async function listIngestionBatches(): Promise<IngestionBatchDto[]> {
  const batches = await prisma.ingestionBatch.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return batches.map((b) => ({
    id: b.id,
    filename: b.filename,
    format: b.format,
    status: b.status,
    totalEmails: b.totalEmails,
    postedCount: b.postedCount,
    quarantinedCount: b.quarantinedCount,
    skippedDuplicateCount: b.skippedDuplicateCount,
    errorMessage: b.errorMessage,
    createdAt: b.createdAt.toISOString(),
    completedAt: b.completedAt?.toISOString() ?? null,
  }));
}
