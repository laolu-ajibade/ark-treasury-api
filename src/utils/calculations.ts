export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function toDecimalString(value: number): string {
  return roundMoney(value).toFixed(2);
}

export interface SortableTransactionLike {
  id: string;
  transactionTime: Date;
  reference: string;
  rawEmailId: string;
  direction: "CREDIT" | "DEBIT";
  amount: number;
}

export function sortTransactionsChronologically<T extends SortableTransactionLike>(
  items: T[],
): T[] {
  return [...items].sort((a, b) => {
    const timeDiff = a.transactionTime.getTime() - b.transactionTime.getTime();
    if (timeDiff !== 0) return timeDiff;

    const refCompare = a.reference.localeCompare(b.reference);
    if (refCompare !== 0) return refCompare;

    return a.rawEmailId.localeCompare(b.rawEmailId);
  });
}

export function computeRunningBalances<T extends SortableTransactionLike>(
  openingBalance: number,
  sortedTransactions: T[],
): Array<T & { estimatedRunningBalance: number }> {
  let running = roundMoney(openingBalance);
  return sortedTransactions.map((tx) => {
    if (tx.direction === "CREDIT") {
      running = roundMoney(running + tx.amount);
    } else {
      running = roundMoney(running - tx.amount);
    }
    return {
      ...tx,
      estimatedRunningBalance: running,
    };
  });
}
