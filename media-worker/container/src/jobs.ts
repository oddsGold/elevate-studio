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
  type Upload,
} from "./platform.ts";
import {
  clampRange,
  isLongFile,
  makeAudioProxy,
  makeProxyLevels,
  makeRangeProxyLevels,
} from "./proxy.ts";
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
  makeRangeProxyLevels: typeof makeRangeProxyLevels;
  makeAudioProxy: typeof makeAudioProxy;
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
  makeRangeProxyLevels,
  makeAudioProxy,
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
type RangeJob = Extract<ClaimedJob, { type: "PROXY_RANGE" }>;
const isRangeJob = (job: ClaimedJob): job is RangeJob => job.type === "PROXY_RANGE";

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

  async function uploadOutputs(
    uploads: Partial<Record<ProxyOutputName, Upload>>,
    files: [ProxyOutputName, string | undefined][],
  ) {
    const outputs: ProxyOutputName[] = [];
    for (const [name, file] of files) {
      const target = uploads[name];
      if (!file || !target) continue;
      await step(`upload ${name}`, () => tools.uploadFile(target.url, target.contentType, file));
      outputs.push(name);
    }
    return outputs;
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
    let remote: MediaInfo | undefined;
    let remoteError: unknown;
    if (jobs.some((job) => (isProxyJob(job) && !job.full) || isRangeJob(job))) {
      try {
        remote = await step("probe source", () => tools.probe(source));
      } catch (err) {
        remoteError = err;
        console.error("Original could not be probed by link", errorText(err));
      }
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
    }

    for (const job of jobs.filter(isRangeJob)) {
      try {
        if (!remote) throw remoteError ?? new Error("Original could not be probed");
        const info = remote;
        if (!info.hasVideo) throw new Error("File has no video track");
        const range = clampRange(job, info);
        if (!range) throw new Error("Range is outside the file");
        const levels = await step("range proxies", () =>
          tools.makeRangeProxyLevels(source, info, workDir, range, `range-${job.id}`),
        );
        const audio =
          job.uploads.audio && info.hasAudio
            ? await step("audio copy", () => tools.makeAudioProxy(source, info, workDir))
            : undefined;
        const outputs = await uploadOutputs(job.uploads, [
          ["high", levels.high],
          ["medium", levels.medium],
          ["low", levels.low],
          ["audio", audio],
        ]);
        await step("complete PROXY_RANGE", () =>
          platform.complete(job.id, { status: "succeeded", media: mediaSummary(info), outputs }),
        );
        results[job.type] = "succeeded";
      } catch (err) {
        await platform.complete(job.id, { status: "failed", error: errorText(err) });
        results[job.type] = `failed: ${errorText(err)}`;
      }
    }
    const rest = jobs.filter((job): job is Exclude<ClaimedJob, RangeJob> => !isRangeJob(job));
    if (rest.length === 0) return { ...report, ...remote, results, timings };

    const local = join(workDir, "source");
    let info: MediaInfo;
    try {
      await step("download", () => tools.download(source, local));
      info = await step("probe", () => tools.probe(local, { readToEnd: true }));
    } catch (err) {
      for (const job of rest) {
        await platform.complete(job.id, { status: "failed", error: errorText(err) });
        results[job.type] = "failed";
      }
      return { ...report, error: errorText(err), results, timings };
    }
    Object.assign(report, { sizeBytes: claim.asset.sizeBytes, ...info });

    for (const job of rest) {
      try {
        if (isProxyJob(job)) {
          if (!info.hasVideo) throw new Error("File has no video track");
          const made = await step("proxies", () => tools.makeProxyLevels(local, info, workDir));
          const outputs = await uploadOutputs(job.uploads, [
            ["high", made.levels.high],
            ["medium", made.levels.medium],
            ["low", made.levels.low],
            ["audio", made.audio],
          ]);
          await step("complete PROXY", () =>
            platform.complete(job.id, { status: "succeeded", media: mediaSummary(info), outputs }),
          );
        } else if (job.type === "THUMBNAIL") {
          const made = await step("thumbnails", () => tools.makeThumbnails(local, info, workDir));
          await step("upload THUMBNAIL", () =>
            tools.upload(job.upload.url, job.upload.contentType, made.strip),
          );
          const poster = job.poster;
          if (poster) {
            await step("upload poster", () =>
              tools.upload(poster.url, poster.contentType, made.poster),
            );
          }
          await step("complete THUMBNAIL", () =>
            platform.complete(job.id, { status: "succeeded" }),
          );
        } else {
          const output = await step("waveform", () => tools.makeWaveform(local, info));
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
