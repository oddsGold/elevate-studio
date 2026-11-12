import type { UsageKind } from "@/shared/constants/plans";

export function formatShare(share: number) {
  if (share === 0) return "0%";
  if (share > 0 && share < 0.01) return "<1%";
  if (share < 0 && share > -0.01) return ">-1%";
  return `${Math.trunc(share * 100)}%`;
}

const AI_KINDS: UsageKind[] = ["CHAT", "PIPELINE", "TRANSCRIBE", "AUTOMASK"];

export function usageGroups(byKind: Record<UsageKind, number>) {
  return [
    { label: "AI", share: AI_KINDS.reduce((sum, kind) => sum + byKind[kind], 0) },
    { label: "Proxies", share: byKind.PROXY },
    { label: "Thumbnails & waveforms", share: byKind.PREVIEW },
  ];
}

const KIND_LABELS: Record<UsageKind, string> = {
  CHAT: "AI chat",
  PIPELINE: "AI edit",
  TRANSCRIBE: "Transcription",
  AUTOMASK: "Auto masks",
  PROXY: "Proxies",
  PREVIEW: "Thumbnails & waveforms",
};

const JOB_LABELS: Record<string, string> = {
  PROXY: "Proxies",
  PROXY_RANGE: "Proxies for a part of a file",
  THUMBNAIL: "Thumbnails",
  WAVEFORM: "Waveform",
};

export function usageEntryLabel(entry: {
  type: "DEBIT" | "RESET" | "ADJUSTMENT";
  kind: UsageKind | null;
  share: number;
  jobType: string | null;
}) {
  if (entry.type === "RESET") return "Usage reset";
  if (entry.type === "ADJUSTMENT") return entry.share < 0 ? "Refund" : "Correction";
  if (entry.jobType && JOB_LABELS[entry.jobType]) return JOB_LABELS[entry.jobType];
  return entry.kind ? KIND_LABELS[entry.kind] : "Usage";
}
