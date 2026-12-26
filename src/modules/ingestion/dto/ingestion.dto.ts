export interface IngestionBatchDto {
  id: string;
  filename: string;
  format: string;
  status: string;
  totalEmails: number;
  postedCount: number;
  quarantinedCount: number;
  skippedDuplicateCount: number;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}
