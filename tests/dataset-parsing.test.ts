import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractBankAlertFields } from "../src/lib/bankAlertExtractor.js";
import { parseCsvEmails } from "../src/lib/csvParser.js";
import { parseMboxEmails } from "../src/lib/mboxParser.js";
import { computeCanonicalEmailHash } from "../src/utils/hash.js";

const csvPath = resolve(process.cwd(), "../docs/assessment/transaction_alerts_raw.csv");
const mboxPath = resolve(process.cwd(), "../docs/assessment/transaction_alerts.mbox");

describe("200-email synthetic dataset parsing & cross-format deduplication", () => {
  const csvEmails = parseCsvEmails(readFileSync(csvPath, "utf-8"));
  const mboxEmails = parseMboxEmails(readFileSync(mboxPath, "utf-8"));

  it("parses all 200 emails from both .csv and .mbox", () => {
    expect(csvEmails).toHaveLength(200);
    expect(mboxEmails).toHaveLength(200);
  });

  it("produces identical canonical content hashes across .csv and .mbox so they are never double-counted", () => {
    const csvHashes = new Set(
      csvEmails.map((e) =>
        computeCanonicalEmailHash({
          messageId: e.messageId,
          fromAddress: e.fromAddress,
          subject: e.subject,
          sentAtUtc: e.sentAtUtc,
          rawTextBody: e.rawTextBody,
        }),
      ),
    );
    const mboxHashes = new Set(
      mboxEmails.map((e) =>
        computeCanonicalEmailHash({
          messageId: e.messageId,
          fromAddress: e.fromAddress,
          subject: e.subject,
          sentAtUtc: e.sentAtUtc,
          rawTextBody: e.rawTextBody,
        }),
      ),
    );

    expect(csvHashes.size).toBe(mboxHashes.size);
    for (const h of csvHashes) {
      expect(mboxHashes.has(h)).toBe(true);
    }
  });

  it("correctly classifies valid alerts, forwards, failed attempts, unmapped accounts, incomplete amounts, and notices", () => {
    let validCount = 0;
    let forwardCount = 0;
    let failedCount = 0;
    let noticeCount = 0;
    let incompleteCount = 0;
    let unmappedCount = 0;

    for (const email of csvEmails) {
      const extracted = extractBankAlertFields(email);
      if (extracted.isNonTransactionNotice) {
        noticeCount++;
      } else if (extracted.isFailedAttempt) {
        failedCount++;
      } else if (extracted.isForwardOrResend) {
        forwardCount++;
      } else if (extracted.parseIssues.length > 0) {
        incompleteCount++;
      } else if (extracted.accountMask === "*9999" || extracted.accountMask === "*7777") {
        unmappedCount++;
      } else {
        validCount++;
      }
    }

    expect(validCount).toBeGreaterThan(140);
    expect(forwardCount).toBeGreaterThan(0);
    expect(failedCount).toBeGreaterThan(0);
    expect(noticeCount).toBeGreaterThan(0);
    expect(incompleteCount).toBeGreaterThan(0);
    expect(unmappedCount).toBeGreaterThan(0);
  });

  it("parses structured bank statement CSV rows into valid extractable ledger entries", () => {
    const statementCsv = [
      "Date,Account,Reference,Description,Debit,Credit,Balance",
      "2026-12-26 10:00 WAT,*1234,STMT001,Customer settlement,,2500000,10500000",
      "2026-12-26 14:15 WAT,*1234,STMT002,Vendor payout,1200000,,9300000",
    ].join("\n");

    const parsed = parseCsvEmails(statementCsv);
    expect(parsed).toHaveLength(2);

    const first = extractBankAlertFields(parsed[0]);
    expect(first.direction).toBe("CREDIT");
    expect(first.amount).toBe(2_500_000);
    expect(first.bankReportedBalance).toBe(10_500_000);
    expect(first.accountMask).toBe("*1234");
    expect(first.reference).toBe("STMT001");

    const second = extractBankAlertFields(parsed[1]);
    expect(second.direction).toBe("DEBIT");
    expect(second.amount).toBe(1_200_000);
    expect(second.bankReportedBalance).toBe(9_300_000);
    expect(second.reference).toBe("STMT002");
  });
});
