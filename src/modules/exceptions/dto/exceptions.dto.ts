export interface ExceptionRecordDto {
  id: string;
  rawEmailId: string;
  batchId: string;
  category: string;
  status: string;
  reason: string;
  extractedPartialJson: unknown;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  email: {
    messageId: string | null;
    fromAddress: string;
    subject: string;
    sentAtWat: string;
    mimeType: string;
    rawTextBody: string;
    rawHtmlBody: string | null;
  };
}
