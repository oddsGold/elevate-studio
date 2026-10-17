import { join } from "node:path";
import { run, type MediaInfo } from "./ffmpeg.ts";

export const PROXY_MAX_BYTES_PER_SEC = 1_048_576;
export const PROXY_MAX_LONGEST_EDGE = 1920;
export const PROXY_KEYFRAME_INTERVAL_SEC = 1;
export const AUDIO_BITRATE = "128k";
const AUDIO_BITS_PER_SEC = 128_000;

export function proxyNeeded(info: MediaInfo, sizeBytes: number) {
  if (!info.hasVideo) return false;
  if (!(info.durationSeconds > 0) || !(sizeBytes > 0)) return true;
  if (sizeBytes / info.durationSeconds > PROXY_MAX_BYTES_PER_SEC) return true;
  if (!info.width || !info.height) return true;
  return Math.max(info.width, info.height) > PROXY_MAX_LONGEST_EDGE;
}

export function proxyVideoKbps(maxBytesPerSec = PROXY_MAX_BYTES_PER_SEC) {
  return Math.max(1, Math.floor((maxBytesPerSec * 8 - AUDIO_BITS_PER_SEC) / 1000));
}

export function proxyScaleFilter(maxEdge = PROXY_MAX_LONGEST_EDGE) {
  return `scale=w='min(${maxEdge},iw)':h='min(${maxEdge},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
}

export function proxyArgs(source: string, output: string) {
  const kbps = proxyVideoKbps();
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    "-i",
    source,
    "-sn",
    "-dn",
    "-vf",
    proxyScaleFilter(),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-b:v",
    `${kbps}k`,
    "-maxrate",
    `${kbps}k`,
    "-bufsize",
    `${kbps * 2}k`,
    "-force_key_frames",
    `expr:gte(t,n_forced*${PROXY_KEYFRAME_INTERVAL_SEC})`,
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    AUDIO_BITRATE,
    "-movflags",
    "+faststart",
    output,
  ];
}

export function audioProxyArgs(source: string, output: string) {
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    "-i",
    source,
    "-vn",
    "-sn",
    "-dn",
    "-c:a",
    "aac",
    "-b:a",
    AUDIO_BITRATE,
    "-movflags",
    "+faststart",
    output,
  ];
}

export async function makeProxy(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasVideo) throw new Error("File has no video track");
  const output = join(workDir, "proxy.mp4");
  await run("ffmpeg", proxyArgs(source, output));
  return output;
}

export async function makeAudioProxy(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasAudio) throw new Error("File has no audio track");
  const output = join(workDir, "audio.m4a");
  await run("ffmpeg", audioProxyArgs(source, output));
  return output;
}
