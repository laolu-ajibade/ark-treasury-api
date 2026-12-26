import { describe, expect, it } from "vitest";
import { categorizeBusinessActivity } from "../src/utils/categorizer.js";

describe("Business activity categorizer", () => {
  it("categorizes loan repayments, export proceeds, logistics, and sales deterministically", () => {
    expect(
      categorizeBusinessActivity("Access Bank Facility", "Monthly loan repayment", "DEBIT"),
    ).toBe("Loan & Financing");

    expect(
      categorizeBusinessActivity("Global Buyer", "Export proceeds settlement", "CREDIT"),
    ).toBe("Export Proceeds");

    expect(
      categorizeBusinessActivity("Depot services", "Warehouse haulage charges", "DEBIT"),
    ).toBe("Logistics & Freight");

    expect(
      categorizeBusinessActivity("Northern Grain Merchants", "Customer settlement", "CREDIT"),
    ).toBe("Sales & Receivables");
  });
});
