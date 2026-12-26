export interface RiskAlertDto {
  id: string;
  accountId: string;
  accountName: string;
  accountMask: string;
  accountIsDeleted: boolean;
  transactionId: string | null;
  transactionReference: string | null;
  ruleType: string;
  severity: string;
  status: string;
  thresholdValue: number;
  observedValue: number;
  message: string;
  triggeredAtUtc: string;
  triggeredAtWat: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  operatorNote: string | null;
}
