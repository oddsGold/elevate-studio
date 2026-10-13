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

export type MediaInfo = { durationSeconds: number; hasVideo: boolean; hasAudio: boolean };

export async function probe(file: string): Promise<MediaInfo> {
  const output = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type",
    "-of",
    "json",
    file,
  ]);
  const info = JSON.parse(output.toString("utf8")) as {
    format?: { duration?: string };
    streams?: { codec_type?: string }[];
  };
  const types = (info.streams ?? []).map((stream) => stream.codec_type);
  return {
    durationSeconds: Number(info.format?.duration ?? 0),
    hasVideo: types.includes("video"),
    hasAudio: types.includes("audio"),
  };
}
