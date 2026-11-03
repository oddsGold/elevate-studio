import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { run, type MediaInfo } from "./ffmpeg.ts";

export const THUMBNAIL_FRAMES = 24;
export const THUMBNAIL_HEIGHT = 360;
export const MAX_STRIP_WIDTH = 16384;
export const POSTER_WIDTH = 640;
export const POSTER_HEIGHT = 360;

function frameScale() {
  const frameWidth = Math.floor(MAX_STRIP_WIDTH / THUMBNAIL_FRAMES);
  return `scale=-2:'min(${THUMBNAIL_HEIGHT},floor(${frameWidth}*ih/iw/2)*2)'`;
}

export function thumbnailTimes(durationSeconds: number) {
  const step = durationSeconds / THUMBNAIL_FRAMES;
  return Array.from({ length: THUMBNAIL_FRAMES }, (_, i) => ((i + 0.5) * step).toFixed(3));
}

const posterScale = () =>
  `scale=${POSTER_WIDTH}:${POSTER_HEIGHT}:force_original_aspect_ratio=decrease:force_divisible_by=2`;

export function seekFilter() {
  const frames = Array.from({ length: THUMBNAIL_FRAMES }, (_, i) => i);
  const scaled = frames.map((i) =>
    i === 0 ? `[f0]${frameScale()}[v0]` : `[${i}:v:0]${frameScale()}[v${i}]`,
  );
  const stacked = `${frames.map((i) => `[v${i}]`).join("")}hstack=inputs=${THUMBNAIL_FRAMES}[out]`;
  return ["[0:v:0]split=2[f0][p0]", `[p0]${posterScale()}[poster]`, ...scaled, stacked].join(";");
}

export function thumbnailArgs(
  source: string,
  durationSeconds: number,
  output: string,
  posterOutput: string,
) {
  const inputs = thumbnailTimes(durationSeconds).flatMap((time) => [
    "-threads",
    "1",
    "-ss",
    time,
    "-i",
    source,
  ]);
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    ...inputs,
    "-filter_complex",
    seekFilter(),
    "-map",
    "[out]",
    "-frames:v",
    "1",
    "-q:v",
    "5",
    output,
    "-map",
    "[poster]",
    "-frames:v",
    "1",
    "-q:v",
    "3",
    posterOutput,
  ];
}

export async function makeThumbnails(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasVideo) throw new Error("File has no video track");
  if (!(info.durationSeconds > 0)) throw new Error("File duration is unknown");
  const output = join(workDir, "thumb.jpg");
  const posterOutput = join(workDir, "poster.jpg");
  await run("ffmpeg", thumbnailArgs(source, info.durationSeconds, output, posterOutput));
  return { strip: await readFile(output), poster: await readFile(posterOutput) };
}
