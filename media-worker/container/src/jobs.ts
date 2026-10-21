import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { displaySize, probe, type MediaInfo } from "./ffmpeg.ts";
import {
  MAX_ERROR_LENGTH,
  type ClaimedJob,
  type MediaSummary,
  type platformClient,
  type ProxyOutputName,
} from "./platform.ts";
import { isLongFile, makeProxyLevels } from "./proxy.ts";
import { makeThumbnails } from "./thumbnails.ts";
import { download, upload, uploadFile } from "./transfer.ts";
import { makeWaveform } from "./waveform.ts";

export const HEARTBEAT_INTERVAL_MS = 60_000;

export type JobTools = {
  platform: Pick<ReturnType<typeof platformClient>, "claim" | "complete" | "heartbeat">;
  download: typeof download;
  probe: typeof probe;
  makeThumbnails: typeof makeThumbnails;
  makeWaveform: typeof makeWaveform;
  makeProxyLevels: typeof makeProxyLevels;
  upload: typeof upload;
  uploadFile: typeof uploadFile;
  heartbeatIntervalMs?: number;
};

export const jobTools = (platform: JobTools["platform"]): JobTools => ({
  platform,
  download,
  probe,
  makeThumbnails,
  makeWaveform,
  makeProxyLevels,
  upload,
  uploadFile,
});

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH) || "Unknown error";

const mediaSummary = (info: MediaInfo): MediaSummary => ({
  durationMs: Math.round(info.durationSeconds * 1000),
  ...displaySize(info),
});

type ProxyJob = Extract<ClaimedJob, { type: "PROXY" }>;
const isProxyJob = (job: ClaimedJob): job is ProxyJob => job.type === "PROXY";

export type JobsReport = {
  results: Record<string, string>;
  timings: Record<string, number>;
  error?: string;
  [field: string]: unknown;
};

export async function runJobs(jobIds: string[], tools: JobTools): Promise<JobsReport> {
  const { platform } = tools;
  const timings: Record<string, number> = {};
  async function step<T>(name: string, fn: () => Promise<T>) {
    const started = performance.now();
    try {
      return await fn();
    } finally {
      timings[name] = Math.round(performance.now() - started);
    }
  }

  const claim = await step("claim", () => platform.claim(jobIds));
  const report: Record<string, unknown> = { assetId: claim.asset.id, kind: claim.asset.kind };
  const results: Record<string, string> = {};
  if (!claim.source || claim.jobs.length === 0) return { ...report, results, timings };
  const source = claim.source;

  const claimed = claim.jobs.map((job) => job.id);
  const beat = setInterval(
    () => void platform.heartbeat(claimed),
    tools.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS,
  );
  const workDir = await mkdtemp(join(tmpdir(), "media-"));
  try {
    let jobs = claim.jobs;
    if (jobs.some((job) => isProxyJob(job) && !job.full)) {
      let remote: MediaInfo | undefined;
      try {
        remote = await step("probe source", () => tools.probe(source));
      } catch (err) {
        console.error("Original could not be probed by link", errorText(err));
      }
      if (remote && isLongFile(remote)) {
        const deferred = jobs.filter((job) => isProxyJob(job) && !job.full);
        for (const job of deferred) {
          await platform.complete(job.id, {
            status: "deferred",
            reason: "LONG_FILE",
            media: mediaSummary(remote),
          });
          results[job.type] = "deferred";
        }
        jobs = jobs.filter((job) => !deferred.includes(job));
        if (jobs.length === 0) return { ...report, ...remote, results, timings };
      }
    }

    const local = join(workDir, "source");
    let info: MediaInfo;
    try {
      await step("download", () => tools.download(source, local));
      info = await step("probe", () => tools.probe(local));
    } catch (err) {
      for (const job of jobs) {
        await platform.complete(job.id, { status: "failed", error: errorText(err) });
        results[job.type] = "failed";
      }
      return { ...report, error: errorText(err), results, timings };
    }
    Object.assign(report, { sizeBytes: claim.asset.sizeBytes, ...info });

    for (const job of jobs) {
      try {
        if (isProxyJob(job)) {
          if (!info.hasVideo) throw new Error("File has no video track");
          const made = await step("proxies", () => tools.makeProxyLevels(local, info, workDir));
          const files: [ProxyOutputName, string | undefined][] = [
            ["high", made.levels.high],
            ["medium", made.levels.medium],
            ["low", made.levels.low],
            ["audio", made.audio],
          ];
          const outputs: ProxyOutputName[] = [];
          for (const [name, file] of files) {
            if (!file) continue;
            const target = job.uploads[name];
            await step(`upload ${name}`, () =>
              tools.uploadFile(target.url, target.contentType, file),
            );
            outputs.push(name);
          }
          await step("complete PROXY", () =>
            platform.complete(job.id, { status: "succeeded", media: mediaSummary(info), outputs }),
          );
        } else {
          const output =
            job.type === "THUMBNAIL"
              ? await step("thumbnails", () => tools.makeThumbnails(local, info, workDir))
              : await step("waveform", () => tools.makeWaveform(local, info));
          await step(`upload ${job.type}`, () =>
            tools.upload(job.upload.url, job.upload.contentType, output),
          );
          await step(`complete ${job.type}`, () =>
            platform.complete(job.id, { status: "succeeded" }),
          );
        }
        results[job.type] = "succeeded";
      } catch (err) {
        await platform.complete(job.id, { status: "failed", error: errorText(err) });
        results[job.type] = `failed: ${errorText(err)}`;
      }
    }
    return { ...report, results, timings };
  } finally {
    clearInterval(beat);
    await rm(workDir, { recursive: true, force: true });
  }
}
