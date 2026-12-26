export type BusinessCategory =
  | "Sales & Receivables"
  | "Export Proceeds"
  | "Supplier & Inventory"
  | "Logistics & Freight"
  | "Payroll & Operations"
  | "Loan & Financing"
  | "Tax & Statutory"
  | "Inter-Account / Capital"
  | "General Treasury";

/**
 * Deterministically classifies a verified transaction into a treasury business activity.
 */
export function categorizeBusinessActivity(
  counterparty: string,
  narration: string,
  direction: "CREDIT" | "DEBIT",
): BusinessCategory {
  const text = `${counterparty} ${narration}`.toLowerCase();

  if (/\b(loan|repayment|facility|interest|principal|credit\s*line|debenture)\b/.test(text)) {
    return "Loan & Financing";
  }
  if (/\b(tax|vat|firs|paye|levy|duty|customs|statutory)\b/.test(text)) {
    return "Tax & Statutory";
  }
  if (/\b(export|fx|usd|eur|proceeds)\b/.test(text)) {
    return "Export Proceeds";
  }
  if (/\b(salary|payroll|wages|staff|rent|utility|utilities|power|office|admin)\b/.test(text)) {
    return "Payroll & Operations";
  }
  if (/\b(depot|freight|delivery|logistics|shipping|haulage|warehouse|transport)\b/.test(text)) {
    return "Logistics & Freight";
  }
  if (
    /\b(supplier|vendor|procurement|inventory|goods|stock|merchants|grain|produce)\b/.test(text)
  ) {
    return direction === "CREDIT" ? "Sales & Receivables" : "Supplier & Inventory";
  }
  if (/\b(capital|equity|inter-?account|funding|sweep|top-?up)\b/.test(text)) {
    return "Inter-Account / Capital";
  }
  if (direction === "CREDIT" || /\b(sale|sales|customer|settlement|invoice|receipt)\b/.test(text)) {
    return direction === "CREDIT" ? "Sales & Receivables" : "Supplier & Inventory";
  }

  return "General Treasury";
}
