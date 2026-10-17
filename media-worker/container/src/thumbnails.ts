import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { run, type MediaInfo } from "./ffmpeg.ts";

export const THUMBNAIL_FRAMES = 24;
export const THUMBNAIL_HEIGHT = 360;
export const MAX_STRIP_WIDTH = 16384;

export const THUMBNAIL_METHODS = ["full", "seek", "keyframe"] as const;
export type ThumbnailMethod = (typeof THUMBNAIL_METHODS)[number];
export const DEFAULT_THUMBNAIL_METHOD: ThumbnailMethod = "seek";

export const isThumbnailMethod = (value: unknown): value is ThumbnailMethod =>
  THUMBNAIL_METHODS.includes(value as ThumbnailMethod);

function frameScale() {
  const frameWidth = Math.floor(MAX_STRIP_WIDTH / THUMBNAIL_FRAMES);
  return `scale=-2:'min(${THUMBNAIL_HEIGHT},floor(${frameWidth}*ih/iw/2)*2)'`;
}

export function thumbnailFilter(durationSeconds: number) {
  return [
    `fps=${THUMBNAIL_FRAMES}/${durationSeconds}`,
    frameScale(),
    `tile=${THUMBNAIL_FRAMES}x1`,
  ].join(",");
}

export function thumbnailTimes(durationSeconds: number) {
  const step = durationSeconds / THUMBNAIL_FRAMES;
  return Array.from({ length: THUMBNAIL_FRAMES }, (_, i) => ((i + 0.5) * step).toFixed(3));
}

export function seekFilter() {
  const frames = Array.from({ length: THUMBNAIL_FRAMES }, (_, i) => i);
  const scaled = frames.map((i) => `[${i}:v:0]${frameScale()}[v${i}]`);
  const stacked = `${frames.map((i) => `[v${i}]`).join("")}hstack=inputs=${THUMBNAIL_FRAMES}[out]`;
  return [...scaled, stacked].join(";");
}

export function thumbnailArgs(
  method: ThumbnailMethod,
  source: string,
  durationSeconds: number,
  output: string,
) {
  const head = ["-v", "error", "-nostdin", "-y"];
  const tail = ["-frames:v", "1", "-q:v", "5", output];
  if (method === "full") {
    return [...head, "-i", source, "-vf", thumbnailFilter(durationSeconds), ...tail];
  }
  const seek = method === "keyframe" ? ["-noaccurate_seek"] : [];
  const inputs = thumbnailTimes(durationSeconds).flatMap((time) => [
    "-threads",
    "1",
    ...seek,
    "-ss",
    time,
    "-i",
    source,
  ]);
  return [...head, ...inputs, "-filter_complex", seekFilter(), "-map", "[out]", ...tail];
}

export async function makeThumbnails(
  source: string,
  info: MediaInfo,
  workDir: string,
  method: ThumbnailMethod = DEFAULT_THUMBNAIL_METHOD,
) {
  if (!info.hasVideo) throw new Error("File has no video track");
  if (!(info.durationSeconds > 0)) throw new Error("File duration is unknown");
  const output = join(workDir, "thumb.jpg");
  await run("ffmpeg", thumbnailArgs(method, source, info.durationSeconds, output));
  return readFile(output);
}
