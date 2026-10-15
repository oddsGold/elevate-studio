import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { probe } from "./ffmpeg.ts";
import { MAX_ERROR_LENGTH, platformClient, type Claim } from "./platform.ts";
import { makeThumbnails } from "./thumbnails.ts";
import { makeWaveform } from "./waveform.ts";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH) || "Unknown error";

async function download(url: string, file: string) {
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Original could not be downloaded: ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(file));
}

async function upload(target: Claim["jobs"][number]["upload"], body: Buffer) {
  const response = await fetch(target.url, {
    method: "PUT",
    headers: { "content-type": target.contentType },
    body: new Uint8Array(body),
  });
  if (!response.ok) throw new Error(`Result could not be uploaded: ${response.status}`);
}

async function main() {
  const jobIds = required("JOB_IDS").split(",").filter(Boolean);
  const platform = platformClient(required("PLATFORM_URL"), required("PROCESSING_HMAC_SECRET"));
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
  if (!claim.source || claim.jobs.length === 0) {
    console.log(JSON.stringify({ ...report, jobs: [], timings }));
    return;
  }

  const workDir = await mkdtemp(join(tmpdir(), "media-"));
  const results: Record<string, string> = {};
  try {
    const source = join(workDir, "source");
    let info: Awaited<ReturnType<typeof probe>>;
    try {
      await step("download", () => download(claim.source!, source));
      info = await step("probe", () => probe(source));
    } catch (err) {
      for (const job of claim.jobs) {
        await platform.complete(job.id, { status: "failed", error: errorText(err) });
        results[job.type] = "failed";
      }
      report.error = errorText(err);
      return;
    }
    Object.assign(report, { sizeBytes: claim.asset.sizeBytes, ...info });

    for (const job of claim.jobs) {
      try {
        const output =
          job.type === "THUMBNAIL"
            ? await step("thumbnails", () => makeThumbnails(source, info, workDir))
            : await step("waveform", () => makeWaveform(source, info));
        await step(`upload ${job.type}`, () => upload(job.upload, output));
        await step(`complete ${job.type}`, () =>
          platform.complete(job.id, { status: "succeeded" }),
        );
        results[job.type] = "succeeded";
      } catch (err) {
        await platform.complete(job.id, { status: "failed", error: errorText(err) });
        results[job.type] = `failed: ${errorText(err)}`;
      }
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
    console.log(JSON.stringify({ ...report, results, timings }));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
