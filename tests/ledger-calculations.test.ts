import { describe, expect, it } from "vitest";
import {
  computeRunningBalances,
  sortTransactionsChronologically,
} from "../src/utils/calculations.js";
import { formatUtcToWat, parseWatOrIsoTimestamp } from "../src/utils/timezone.js";

describe("Deterministic ledger sorting, running balance & WAT timezone", () => {
  it("breaks equal timestamps deterministically by reference then rawEmailId", () => {
    const sameTime = new Date("2026-12-25T10:00:00.000Z");
    const unordered = [
      {
        id: "2",
        transactionTime: sameTime,
        reference: "TXN010",
        rawEmailId: "r2",
        direction: "DEBIT" as const,
        amount: 2_000_000,
      },
      {
        id: "1",
        transactionTime: sameTime,
        reference: "TXN005",
        rawEmailId: "r1",
        direction: "CREDIT" as const,
        amount: 1_000_000,
      },
    ];

    const sorted = sortTransactionsChronologically(unordered);
    expect(sorted.map((s) => s.reference)).toEqual(["TXN005", "TXN010"]);

    const withBalances = computeRunningBalances(8_000_000, sorted);
    expect(withBalances[0].estimatedRunningBalance).toBe(9_000_000);
    expect(withBalances[1].estimatedRunningBalance).toBe(7_000_000);
  });

  it("parses Bank A and Bank B WAT timestamps to UTC and formats back to WAT", () => {
    const bankADate = parseWatOrIsoTimestamp("29-Dec-2026 12:30 WAT");
    expect(bankADate?.toISOString()).toBe("2026-12-29T11:30:00.000Z");
    expect(bankADate ? formatUtcToWat(bankADate) : "").toBe("29 Dec 2026 12:30 WAT");

    const bankBDate = parseWatOrIsoTimestamp("29/12/2026 01:35 PM WAT");
    expect(bankBDate?.toISOString()).toBe("2026-12-29T12:35:00.000Z");
    expect(bankBDate ? formatUtcToWat(bankBDate) : "").toBe("29 Dec 2026 13:35 WAT");
  });
});
