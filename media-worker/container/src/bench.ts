import { mkdtemp, rm, stat } from "node:fs/promises";
import { availableParallelism, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { probe } from "./ffmpeg.ts";
import { MAX_ERROR_LENGTH, SIGNATURE_HEADER, signRequest, TIMESTAMP_HEADER } from "./platform.ts";
import { isThumbnailMethod, makeThumbnails, type ThumbnailMethod } from "./thumbnails.ts";
import { download, upload } from "./transfer.ts";
import { makeWaveform } from "./waveform.ts";

export const MAX_BENCH_ROUNDS = 5;
const REPORT_ATTEMPTS = 3;

export type BenchConfig = {
  id: string;
  machine: string;
  file: string;
  sourceUrl: string;
  methods: ThumbnailMethod[];
  rounds: number;
  stripUrls: Partial<Record<ThumbnailMethod, string>>;
  resultsUrl: string;
  secret: string;
};

export type BenchResult = {
  benchId: string;
  machine: string;
  file: string;
  method: ThumbnailMethod;
  round: number;
  cpus: number;
  memoryBytes: number;
  sizeBytes?: number;
  durationSeconds?: number;
  hasAudio?: boolean;
  stripBytes?: number;
  timings: Record<string, number>;
  error?: string;
};

export type BenchTools = {
  download: typeof download;
  probe: typeof probe;
  makeThumbnails: typeof makeThumbnails;
  makeWaveform: typeof makeWaveform;
  upload: typeof upload;
  report: (result: BenchResult) => Promise<void>;
};

export function benchConfig(env: Record<string, string | undefined>): BenchConfig | null {
  if (!env.BENCH_ID) return null;
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  const methods = need("BENCH_METHODS").split(",");
  if (methods.length === 0 || !methods.every(isThumbnailMethod)) {
    throw new Error("BENCH_METHODS is invalid");
  }
  const rounds = Number(need("BENCH_ROUNDS"));
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_BENCH_ROUNDS) {
    throw new Error("BENCH_ROUNDS is invalid");
  }
  return {
    id: env.BENCH_ID,
    machine: need("BENCH_MACHINE"),
    file: need("BENCH_FILE"),
    sourceUrl: need("BENCH_SOURCE_URL"),
    methods,
    rounds,
    stripUrls: env.BENCH_STRIP_URLS ? JSON.parse(env.BENCH_STRIP_URLS) : {},
    resultsUrl: need("BENCH_RESULTS_URL"),
    secret: need("PROCESSING_HMAC_SECRET"),
  };
}

export function benchReporter(resultsUrl: string, secret: string, retryDelayMs = 1000) {
  return async (result: BenchResult) => {
    const body = JSON.stringify(result);
    for (let attempt = 1; ; attempt++) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      let status: number;
      try {
        const response = await fetch(resultsUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [TIMESTAMP_HEADER]: timestamp,
            [SIGNATURE_HEADER]: signRequest(secret, timestamp, body),
          },
          body,
        });
        status = response.status;
      } catch (err) {
        if (attempt >= REPORT_ATTEMPTS) throw err;
        status = 0;
      }
      if (status >= 200 && status < 300) return;
      if ((status > 0 && status < 500) || attempt >= REPORT_ATTEMPTS) {
        throw new Error(`Bench result was refused: ${status}`);
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
    }
  };
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH) || "Unknown error";

async function benchRun(
  config: BenchConfig,
  tools: BenchTools,
  method: ThumbnailMethod,
  round: number,
): Promise<BenchResult> {
  const result: BenchResult = {
    benchId: config.id,
    machine: config.machine,
    file: config.file,
    method,
    round,
    cpus: availableParallelism(),
    memoryBytes: totalmem(),
    timings: {},
  };
  async function step<T>(name: string, fn: () => Promise<T>) {
    const started = performance.now();
    try {
      return await fn();
    } finally {
      result.timings[name] = Math.round(performance.now() - started);
    }
  }

  const workDir = await mkdtemp(join(tmpdir(), "bench-"));
  try {
    const source = join(workDir, "source");
    await step("download", () => tools.download(config.sourceUrl, source));
    result.sizeBytes = (await stat(source)).size;
    const info = await step("probe", () => tools.probe(source));
    result.durationSeconds = info.durationSeconds;
    result.hasAudio = info.hasAudio;
    const strip = await step("thumbnails", () =>
      tools.makeThumbnails(source, info, workDir, method),
    );
    result.stripBytes = strip.length;
    await step("waveform", () => tools.makeWaveform(source, info));
    const stripUrl = config.stripUrls[method];
    if (round === 1 && stripUrl) await tools.upload(stripUrl, "image/jpeg", strip);
  } catch (err) {
    result.error = errorText(err);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
  return result;
}

export async function runBench(
  config: BenchConfig,
  tools: BenchTools = {
    download,
    probe,
    makeThumbnails,
    makeWaveform,
    upload,
    report: benchReporter(config.resultsUrl, config.secret),
  },
) {
  for (let round = 1; round <= config.rounds; round++) {
    for (const method of config.methods) {
      const result = await benchRun(config, tools, method, round);
      console.log(JSON.stringify(result));
      await tools.report(result);
    }
  }
}
