import type { ErrorReason } from "@/server/modules/stats/processing";

export const JOB_TYPES: Record<string, string> = {
  THUMBNAIL: "Thumbnails",
  WAVEFORM: "Waveform",
  PROXY: "Proxy",
  PROXY_RANGE: "Proxy of a part",
};

export const ERROR_REASONS: Record<ErrorReason, string> = {
  LIMIT: "Weekly limit, subscription or storage",
  NOT_PICKED_UP: "Worker didn't pick it up",
  STOPPED_RESPONDING: "Worker stopped responding",
  CRASHED: "Worker crashed or ran out of time",
  FILE: "File can't be processed",
  FFMPEG: "ffmpeg failed",
  TRANSFER: "Download or upload failed",
  OTHER: "Other",
};

export function formatSeconds(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 1) return "<1 s";
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 90 * 60) return `${(seconds / 60).toFixed(1)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}
