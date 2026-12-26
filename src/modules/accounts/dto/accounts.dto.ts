export interface AccountDto {
  id: string;
  entityName: string;
  bankName: string;
  senderDomains: string[];
  accountMask: string;
  aliases: string[];
  currency: string;
  openingBalance: number;
  openingBalanceAsOf: string;
  liquidityFloor: number;
  largeOutgoingThreshold: number;
  estimatedBalance: number;
  bankReportedBalance: number | null;
  variance: number | null;
  transactionCount: number;
  openAlertsCount: number;
}
