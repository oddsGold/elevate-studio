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

export const PROXY_LEVELS = [
  { name: "high", maxEdge: 1920, crf: 23, maxrateKbps: 6000 },
  { name: "medium", maxEdge: 1280, crf: 24, maxrateKbps: 3000 },
  { name: "low", maxEdge: 640, crf: 28, maxrateKbps: 800 },
] as const;

export type ProxyLevel = (typeof PROXY_LEVELS)[number];
export type ProxyLevelName = ProxyLevel["name"];
export type ProxyOutput = { level: ProxyLevel; path: string };

export function proxyLevelOutputArgs(level: ProxyLevel, output: string) {
  return [
    "-sn",
    "-dn",
    "-vf",
    proxyScaleFilter(level.maxEdge),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    String(level.crf),
    "-maxrate",
    `${level.maxrateKbps}k`,
    "-bufsize",
    `${level.maxrateKbps * 2}k`,
    "-force_key_frames",
    `expr:gte(t,n_forced*${PROXY_KEYFRAME_INTERVAL_SEC})`,
    "-pix_fmt",
    "yuv420p",
    "-an",
    "-movflags",
    "+faststart",
    output,
  ];
}

export const LONG_FILE_SECONDS = { uhd: 15 * 60, hd: 30 * 60 } as const;

export function isLongFile(info: MediaInfo) {
  const uhd = !!info.width && !!info.height && Math.max(info.width, info.height) > 1920;
  return info.durationSeconds > (uhd ? LONG_FILE_SECONDS.uhd : LONG_FILE_SECONDS.hd);
}

export function proxyLevelsFor(info: MediaInfo): ProxyLevel[] {
  if (!info.width || !info.height) return [...PROXY_LEVELS];
  const edge = Math.max(info.width, info.height);
  const top = PROXY_LEVELS.findLastIndex((level) => level.maxEdge >= edge);
  return PROXY_LEVELS.slice(Math.max(top, 0));
}

function audioOutputArgs(output: string) {
  return [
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

export type ProxyRange = { startMs: number; endMs: number };

const seconds = (ms: number) => (ms / 1000).toFixed(3);

export function networkInputArgs(source: string) {
  return /^https?:\/\//.test(source)
    ? ["-reconnect", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "10"]
    : [];
}

export function rangeInputArgs({ startMs, endMs }: ProxyRange) {
  return ["-ss", seconds(startMs), "-t", seconds(endMs - startMs)];
}

export function proxyLevelsArgs(
  source: string,
  outputs: ProxyOutput[],
  audio?: string,
  range?: ProxyRange,
) {
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    ...networkInputArgs(source),
    ...(range ? rangeInputArgs(range) : []),
    "-i",
    source,
    ...outputs.flatMap(({ level, path }) => proxyLevelOutputArgs(level, path)),
    ...(audio ? audioOutputArgs(audio) : []),
  ];
}

export function audioProxyArgs(source: string, output: string) {
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    ...networkInputArgs(source),
    "-i",
    source,
    ...audioOutputArgs(output),
  ];
}

export async function makeProxy(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasVideo) throw new Error("File has no video track");
  const output = join(workDir, "proxy.mp4");
  await run("ffmpeg", proxyArgs(source, output));
  return output;
}

const levelOutput = (level: ProxyLevel, workDir: string, prefix = "proxy") => ({
  level,
  path: join(workDir, `${prefix}-${level.name}.mp4`),
});

export async function makeProxyLevel(
  source: string,
  info: MediaInfo,
  workDir: string,
  level: ProxyLevel,
) {
  if (!info.hasVideo) throw new Error("File has no video track");
  const output = levelOutput(level, workDir);
  await run("ffmpeg", proxyLevelsArgs(source, [output]));
  return output.path;
}

export async function makeProxyLevels(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasVideo) throw new Error("File has no video track");
  const outputs = proxyLevelsFor(info).map((level) => levelOutput(level, workDir));
  const audio = info.hasAudio ? join(workDir, "audio.m4a") : undefined;
  await run("ffmpeg", proxyLevelsArgs(source, outputs, audio));
  const levels: Partial<Record<ProxyLevelName, string>> = Object.fromEntries(
    outputs.map(({ level, path }) => [level.name, path]),
  );
  return { levels, audio };
}

export function clampRange(range: ProxyRange, info: MediaInfo): ProxyRange | null {
  const durationMs = Math.round(info.durationSeconds * 1000);
  const startMs = Math.max(0, range.startMs);
  const endMs = durationMs > 0 ? Math.min(range.endMs, durationMs) : range.endMs;
  return endMs > startMs ? { startMs, endMs } : null;
}

export async function makeRangeProxyLevels(
  source: string,
  info: MediaInfo,
  workDir: string,
  range: ProxyRange,
  prefix = "range",
) {
  if (!info.hasVideo) throw new Error("File has no video track");
  const outputs = proxyLevelsFor(info).map((level) => levelOutput(level, workDir, prefix));
  await run("ffmpeg", proxyLevelsArgs(source, outputs, undefined, range));
  const levels: Partial<Record<ProxyLevelName, string>> = Object.fromEntries(
    outputs.map(({ level, path }) => [level.name, path]),
  );
  return levels;
}

export async function makeAudioProxy(source: string, info: MediaInfo, workDir: string) {
  if (!info.hasAudio) throw new Error("File has no audio track");
  const output = join(workDir, "audio.m4a");
  await run("ffmpeg", audioProxyArgs(source, output));
  return output;
}
