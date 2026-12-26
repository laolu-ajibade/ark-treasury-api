-- CreateEnum
CREATE TYPE "ExportFormat" AS ENUM ('MBOX', 'CSV', 'IMAGE');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "TransactionDirection" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "ExceptionCategory" AS ENUM ('DUPLICATE_OR_RESEND', 'FAILED_ATTEMPT', 'INCOMPLETE_OR_UNREADABLE', 'UNMAPPED_ACCOUNT', 'NON_TRANSACTION_NOTICE');

-- CreateEnum
CREATE TYPE "ExceptionStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "RiskRuleType" AS ENUM ('LOW_LIQUIDITY', 'LARGE_OUTGOING_TRANSFER');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'OPERATOR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountRegistry" (
    "id" TEXT NOT NULL,
    "entityName" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "senderDomains" TEXT[],
    "accountMask" TEXT NOT NULL,
    "aliases" TEXT[],
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "openingBalance" DECIMAL(18,2) NOT NULL,
    "openingBalanceAsOf" TIMESTAMP(3) NOT NULL,
    "liquidityFloor" DECIMAL(18,2) NOT NULL,
    "largeOutgoingThreshold" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountRegistry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngestionBatch" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "format" "ExportFormat" NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'PROCESSING',
    "totalEmails" INTEGER NOT NULL DEFAULT 0,
    "postedCount" INTEGER NOT NULL DEFAULT 0,
    "quarantinedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedDuplicateCount" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "IngestionBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RawEmail" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "messageId" TEXT,
    "contentHash" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "toAddress" TEXT,
    "subject" TEXT NOT NULL,
    "rawDateHeader" TEXT NOT NULL,
    "sentAtUtc" TIMESTAMP(3) NOT NULL,
    "mimeType" TEXT NOT NULL,
    "rawTextBody" TEXT NOT NULL,
    "rawHtmlBody" TEXT,
    "rawHeaders" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RawEmail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transaction" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "rawEmailId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "direction" "TransactionDirection" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "counterparty" TEXT NOT NULL,
    "narration" TEXT NOT NULL,
    "transactionTime" TIMESTAMP(3) NOT NULL,
    "bankReportedBalance" DECIMAL(18,2),
    "estimatedRunningBalance" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExceptionRecord" (
    "id" TEXT NOT NULL,
    "rawEmailId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "category" "ExceptionCategory" NOT NULL,
    "status" "ExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "extractedPartialJson" JSONB,
    "resolutionNote" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExceptionRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RiskAlert" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "transactionId" TEXT,
    "ruleType" "RiskRuleType" NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "thresholdValue" DECIMAL(18,2) NOT NULL,
    "observedValue" DECIMAL(18,2) NOT NULL,
    "message" TEXT NOT NULL,
    "triggeredAt" TIMESTAMP(3) NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "operatorNote" TEXT,

    CONSTRAINT "RiskAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "actorEmail" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshToken_userId_idx" ON "RefreshToken"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountRegistry_bankName_accountMask_key" ON "AccountRegistry"("bankName", "accountMask");

-- CreateIndex
CREATE INDEX "IngestionBatch_createdAt_idx" ON "IngestionBatch"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RawEmail_contentHash_key" ON "RawEmail"("contentHash");

-- CreateIndex
CREATE INDEX "RawEmail_batchId_idx" ON "RawEmail"("batchId");

-- CreateIndex
CREATE INDEX "RawEmail_messageId_idx" ON "RawEmail"("messageId");

-- CreateIndex
CREATE INDEX "Transaction_accountId_transactionTime_reference_idx" ON "Transaction"("accountId", "transactionTime", "reference");

-- CreateIndex
CREATE INDEX "Transaction_rawEmailId_idx" ON "Transaction"("rawEmailId");

-- CreateIndex
CREATE INDEX "Transaction_batchId_idx" ON "Transaction"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_accountId_reference_direction_amount_transactio_key" ON "Transaction"("accountId", "reference", "direction", "amount", "transactionTime");

-- CreateIndex
CREATE INDEX "ExceptionRecord_category_status_idx" ON "ExceptionRecord"("category", "status");

-- CreateIndex
CREATE INDEX "ExceptionRecord_rawEmailId_idx" ON "ExceptionRecord"("rawEmailId");

-- CreateIndex
CREATE INDEX "ExceptionRecord_batchId_idx" ON "ExceptionRecord"("batchId");

-- CreateIndex
CREATE INDEX "RiskAlert_accountId_status_idx" ON "RiskAlert"("accountId", "status");

-- CreateIndex
CREATE INDEX "RiskAlert_ruleType_status_idx" ON "RiskAlert"("ruleType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RiskAlert_accountId_transactionId_ruleType_key" ON "RiskAlert"("accountId", "transactionId", "ruleType");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestionBatch" ADD CONSTRAINT "IngestionBatch_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RawEmail" ADD CONSTRAINT "RawEmail_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "IngestionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "AccountRegistry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_rawEmailId_fkey" FOREIGN KEY ("rawEmailId") REFERENCES "RawEmail"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "IngestionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExceptionRecord" ADD CONSTRAINT "ExceptionRecord_rawEmailId_fkey" FOREIGN KEY ("rawEmailId") REFERENCES "RawEmail"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExceptionRecord" ADD CONSTRAINT "ExceptionRecord_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "IngestionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiskAlert" ADD CONSTRAINT "RiskAlert_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "AccountRegistry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiskAlert" ADD CONSTRAINT "RiskAlert_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
