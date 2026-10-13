import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { run, type MediaInfo } from "./ffmpeg.ts";

export const THUMBNAIL_FRAMES = 24;
export const THUMBNAIL_HEIGHT = 360;
export const MAX_STRIP_WIDTH = 16384;

export function thumbnailFilter(durationSeconds: number) {
  const frameWidth = Math.floor(MAX_STRIP_WIDTH / THUMBNAIL_FRAMES);
  return [
    `fps=${THUMBNAIL_FRAMES}/${durationSeconds}`,
    `scale=-2:'min(${THUMBNAIL_HEIGHT},floor(${frameWidth}*ih/iw/2)*2)'`,
    `tile=${THUMBNAIL_FRAMES}x1`,
  ].join(",");
}

export async function makeThumbnails(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasVideo) throw new Error("File has no video track");
  if (!(info.durationSeconds > 0)) throw new Error("File duration is unknown");
  const output = join(workDir, "thumb.jpg");
  await run("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-y",
    "-i",
    source,
    "-vf",
    thumbnailFilter(info.durationSeconds),
    "-frames:v",
    "1",
    "-q:v",
    "5",
    output,
  ]);
  return readFile(output);
}
