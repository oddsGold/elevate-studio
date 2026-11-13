export type ProjectSummary = {
  id: string;
  name: string;
  updatedAt: string;
  sizeBytes: number;
  durationMs: number | null;
  clipCount: number | null;
  coverUrl: string | null;
  ownerEmail?: string;
};
