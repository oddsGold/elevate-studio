import { spawn } from "node:child_process";

export function run(command: string, args: string[], onData?: (chunk: Buffer) => void) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const output: Buffer[] = [];
    let errors = "";
    child.stdout.on("data", (chunk: Buffer) => (onData ? onData(chunk) : output.push(chunk)));
    child.stderr.on("data", (chunk: Buffer) => {
      errors = (errors + chunk.toString("utf8")).slice(-2000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(output));
      else reject(new Error(`${command} exited with ${code}: ${errors.trim()}`));
    });
  });
}

export type MediaInfo = {
  durationSeconds: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width?: number;
  height?: number;
  rotation?: number;
};

const knownSeconds = (value: string | undefined) => {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
};

export function lastProgressSeconds(progress: string) {
  const times = [...progress.matchAll(/^out_time_us=(\d+)$/gm)].map((match) => Number(match[1]));
  return Math.max(0, ...times) / 1_000_000;
}

export async function readDuration(file: string) {
  const progress = await run("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-i",
    file,
    "-map",
    "0:v?",
    "-map",
    "0:a?",
    "-c",
    "copy",
    "-f",
    "null",
    "-progress",
    "pipe:1",
    "-nostats",
    "-",
  ]);
  return lastProgressSeconds(progress.toString("utf8"));
}

export async function probe(
  file: string,
  { readToEnd = false }: { readToEnd?: boolean } = {},
): Promise<MediaInfo> {
  const output = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,width,height:stream_side_data=rotation:stream_tags=rotate",
    "-of",
    "json",
    file,
  ]);
  const info = JSON.parse(output.toString("utf8")) as {
    format?: { duration?: string };
    streams?: {
      codec_type?: string;
      width?: number;
      height?: number;
      side_data_list?: { rotation?: number }[];
      tags?: { rotate?: string };
    }[];
  };
  const streams = info.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const rotation =
    Number(
      video?.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ??
        video?.tags?.rotate ??
        0,
    ) || 0;
  const headerSeconds = knownSeconds(info.format?.duration);
  return {
    durationSeconds: headerSeconds || (readToEnd ? await readDuration(file) : 0),
    hasVideo: !!video,
    hasAudio: streams.some((stream) => stream.codec_type === "audio"),
    ...(video?.width && video?.height ? { width: video.width, height: video.height } : {}),
    ...(rotation ? { rotation } : {}),
  };
}

export function displaySize(info: MediaInfo) {
  if (!info.width || !info.height) return {};
  return Math.abs(info.rotation ?? 0) % 180 === 90
    ? { width: info.height, height: info.width }
    : { width: info.width, height: info.height };
}
