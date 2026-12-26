import { ALERT_STATUS, AUDIT_ACTION, ENTITY_TYPE } from "../../../config/constants/index.js";
import { NotFoundError } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { formatUtcToWat } from "../../../utils/timezone.js";
import { recordAuditLog } from "../../audit/services/audit.service.js";
import type { RiskAlertDto } from "../dto/alerts.dto.js";

function mapAlert(row: {
  id: string;
  accountId: string;
  transactionId: string | null;
  ruleType: string;
  severity: string;
  status: string;
  thresholdValue: unknown;
  observedValue: unknown;
  message: string;
  triggeredAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  operatorNote: string | null;
  account: { entityName: string; accountMask: string; deletedAt: Date | null };
  transaction: { reference: string } | null;
}): RiskAlertDto {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: row.account.entityName,
    accountMask: row.account.accountMask,
    accountIsDeleted: Boolean(row.account.deletedAt),
    transactionId: row.transactionId,
    transactionReference: row.transaction?.reference ?? null,
    ruleType: row.ruleType,
    severity: row.severity,
    status: row.status,
    thresholdValue: Number(row.thresholdValue),
    observedValue: Number(row.observedValue),
    message: row.message,
    triggeredAtUtc: row.triggeredAt.toISOString(),
    triggeredAtWat: formatUtcToWat(row.triggeredAt),
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    operatorNote: row.operatorNote,
  };
}

export async function listAlerts(filters: {
  accountId?: string;
  ruleType?: "LOW_LIQUIDITY" | "LARGE_OUTGOING_TRANSFER";
  status?: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
}): Promise<RiskAlertDto[]> {
  const rows = await prisma.riskAlert.findMany({
    where: {
      ...(filters.accountId ? { accountId: filters.accountId } : {}),
      ...(filters.ruleType ? { ruleType: filters.ruleType } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    },
    orderBy: { triggeredAt: "desc" },
    include: {
      account: { select: { entityName: true, accountMask: true, deletedAt: true } },
      transaction: { select: { reference: true } },
    },
  });

  return rows.map(mapAlert);
}

export async function updateAlertStatus(
  id: string,
  targetStatus: "ACKNOWLEDGED" | "RESOLVED",
  note: string | undefined,
  actor: { id: string; email: string },
): Promise<RiskAlertDto> {
  const existing = await prisma.riskAlert.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Risk alert not found");

  const updated = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const row = await tx.riskAlert.update({
      where: { id },
      data: {
        status: targetStatus,
        ...(targetStatus === ALERT_STATUS.ACKNOWLEDGED ? { acknowledgedAt: now } : {}),
        ...(targetStatus === ALERT_STATUS.RESOLVED ? { resolvedAt: now } : {}),
        ...(note !== undefined ? { operatorNote: note } : {}),
      },
      include: {
        account: { select: { entityName: true, accountMask: true, deletedAt: true } },
        transaction: { select: { reference: true } },
      },
    });

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action:
        targetStatus === ALERT_STATUS.ACKNOWLEDGED
          ? AUDIT_ACTION.ALERT_ACKNOWLEDGED
          : AUDIT_ACTION.ALERT_RESOLVED,
      entityType: ENTITY_TYPE.RISK_ALERT,
      entityId: id,
    });

    return row;
  });

  return mapAlert(updated);
}
