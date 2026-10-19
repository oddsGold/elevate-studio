import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { availableParallelism, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { probe } from "./ffmpeg.ts";
import { MAX_ERROR_LENGTH, SIGNATURE_HEADER, signRequest, TIMESTAMP_HEADER } from "./platform.ts";
import {
  makeAudioProxy,
  makeProxy,
  makeProxyLevel,
  makeProxyLevels,
  proxyLevelsFor,
  proxyNeeded,
  type ProxyLevelName,
} from "./proxy.ts";
import { isThumbnailMethod, makeThumbnails, type ThumbnailMethod } from "./thumbnails.ts";
import { download, upload, uploadFile } from "./transfer.ts";
import { makeWaveform } from "./waveform.ts";

export const MAX_BENCH_ROUNDS = 5;
const REPORT_ATTEMPTS = 3;

const PROXY_METHODS = ["proxy", "proxy3", "proxy3-separate"] as const;
type ProxyMethod = (typeof PROXY_METHODS)[number];
export type BenchMethod = ThumbnailMethod | ProxyMethod;
const isBenchMethod = (value: string): value is BenchMethod =>
  (PROXY_METHODS as readonly string[]).includes(value) || isThumbnailMethod(value);

export type BenchRun = {
  id: string;
  machine: string;
  file: string;
  sourceUrl: string;
  methods: BenchMethod[];
  rounds: number;
  outputUrls: Partial<Record<string, string>>;
};

export type BenchConfig = BenchRun & { resultsUrl: string; secret: string };

export type BenchResult = {
  benchId: string;
  machine: string;
  file: string;
  method: BenchMethod;
  round: number;
  cpus: number;
  memoryBytes: number;
  sizeBytes?: number;
  durationSeconds?: number;
  hasAudio?: boolean;
  width?: number;
  height?: number;
  proxyNeeded?: boolean;
  stripBytes?: number;
  proxyBytes?: number;
  audioBytes?: number;
  proxies?: Partial<Record<ProxyLevelName, { bytes: number; width?: number; height?: number }>>;
  timings: Record<string, number>;
  cpu?: Record<string, number>;
  error?: string;
};

export type BenchTools = {
  download: typeof download;
  probe: typeof probe;
  makeThumbnails: typeof makeThumbnails;
  makeWaveform: typeof makeWaveform;
  makeProxy: typeof makeProxy;
  makeAudioProxy: typeof makeAudioProxy;
  makeProxyLevel: typeof makeProxyLevel;
  makeProxyLevels: typeof makeProxyLevels;
  childCpuMs: () => Promise<number | undefined>;
  upload: typeof upload;
  uploadFile: typeof uploadFile;
  report: (result: BenchResult) => Promise<void>;
};

export function benchConfig(env: Record<string, string | undefined>): BenchConfig | null {
  if (!env.BENCH_ID) return null;
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  return {
    ...benchRun({
      id: env.BENCH_ID,
      machine: need("BENCH_MACHINE"),
      file: need("BENCH_FILE"),
      sourceUrl: need("BENCH_SOURCE_URL"),
      methods: need("BENCH_METHODS").split(","),
      rounds: Number(need("BENCH_ROUNDS")),
      outputUrls: env.BENCH_OUTPUT_URLS ? JSON.parse(env.BENCH_OUTPUT_URLS) : {},
    }),
    resultsUrl: need("BENCH_RESULTS_URL"),
    secret: need("PROCESSING_HMAC_SECRET"),
  };
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

export function benchRun(input: unknown): BenchRun {
  const run = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  for (const name of ["id", "machine", "file", "sourceUrl"] as const) {
    if (!isText(run[name])) throw new Error(`Bench ${name} is not set`);
  }
  const { methods, rounds, outputUrls = {} } = run;
  if (
    !Array.isArray(methods) ||
    methods.length === 0 ||
    !methods.every((method) => typeof method === "string" && isBenchMethod(method))
  ) {
    throw new Error("Bench methods are invalid");
  }
  if (
    typeof rounds !== "number" ||
    !Number.isInteger(rounds) ||
    rounds < 1 ||
    rounds > MAX_BENCH_ROUNDS
  ) {
    throw new Error("Bench rounds are invalid");
  }
  if (
    typeof outputUrls !== "object" ||
    outputUrls === null ||
    !Object.values(outputUrls).every(isText)
  ) {
    throw new Error("Bench output URLs are invalid");
  }
  return {
    id: run.id as string,
    machine: run.machine as string,
    file: run.file as string,
    sourceUrl: run.sourceUrl as string,
    methods,
    rounds,
    outputUrls: outputUrls as Record<string, string>,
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

const CLOCK_TICKS_PER_SEC = 100;

export function parseChildCpuMs(stat: string) {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const ticks = Number(fields[13]) + Number(fields[14]);
  return Number.isFinite(ticks) ? Math.round((ticks * 1000) / CLOCK_TICKS_PER_SEC) : undefined;
}

export async function childCpuMs() {
  try {
    return parseChildCpuMs(await readFile("/proc/self/stat", "utf8"));
  } catch {
    return undefined;
  }
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH) || "Unknown error";

async function benchOnce(
  config: BenchRun,
  tools: BenchTools,
  method: BenchMethod,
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
    const cpuBefore = await tools.childCpuMs();
    try {
      return await fn();
    } finally {
      result.timings[name] = Math.round(performance.now() - started);
      const cpuAfter = await tools.childCpuMs();
      if (cpuBefore !== undefined && cpuAfter !== undefined && cpuAfter > cpuBefore) {
        result.cpu = { ...result.cpu, [name]: cpuAfter - cpuBefore };
      }
    }
  }
  async function keepProxy(name: ProxyLevelName, file: string) {
    const outputInfo = await tools.probe(file);
    result.proxies = {
      ...result.proxies,
      [name]: {
        bytes: (await stat(file)).size,
        ...(outputInfo.width && outputInfo.height
          ? { width: outputInfo.width, height: outputInfo.height }
          : {}),
      },
    };
    const url = config.outputUrls[`${method}-${name}`];
    if (url) await step(`upload ${name}`, () => tools.uploadFile(url, "video/mp4", file));
  }
  async function keepAudio(file: string) {
    result.audioBytes = (await stat(file)).size;
    const url = config.outputUrls[`${method}-audio`];
    if (url) await step("upload audio", () => tools.uploadFile(url, "audio/mp4", file));
  }

  const workDir = await mkdtemp(join(tmpdir(), "bench-"));
  try {
    const source = join(workDir, "source");
    await step("download", () => tools.download(config.sourceUrl, source));
    result.sizeBytes = (await stat(source)).size;
    const info = await step("probe", () => tools.probe(source));
    result.durationSeconds = info.durationSeconds;
    result.hasAudio = info.hasAudio;
    result.width = info.width;
    result.height = info.height;
    if (method === "proxy") {
      result.proxyNeeded = proxyNeeded(info, result.sizeBytes);
      const proxy = await step("proxy", () => tools.makeProxy(source, info, workDir));
      result.proxyBytes = (await stat(proxy)).size;
      const proxyUrl = config.outputUrls.proxy;
      if (proxyUrl) {
        await step("upload proxy", () => tools.uploadFile(proxyUrl, "video/mp4", proxy));
      }
      if (info.hasAudio) {
        const audio = await step("audio", () => tools.makeAudioProxy(source, info, workDir));
        result.audioBytes = (await stat(audio)).size;
        const audioUrl = config.outputUrls.audio;
        if (audioUrl) {
          await step("upload audio", () => tools.uploadFile(audioUrl, "audio/mp4", audio));
        }
      }
    } else if (method === "proxy3") {
      result.proxyNeeded = proxyNeeded(info, result.sizeBytes);
      const files = await step("proxies", () => tools.makeProxyLevels(source, info, workDir));
      for (const [name, file] of Object.entries(files.levels) as [ProxyLevelName, string][]) {
        await keepProxy(name, file);
      }
      if (files.audio) await keepAudio(files.audio);
    } else if (method === "proxy3-separate") {
      result.proxyNeeded = proxyNeeded(info, result.sizeBytes);
      for (const level of proxyLevelsFor(info)) {
        const file = await step(`proxy ${level.name}`, () =>
          tools.makeProxyLevel(source, info, workDir, level),
        );
        await keepProxy(level.name, file);
      }
      if (info.hasAudio) {
        await keepAudio(await step("audio", () => tools.makeAudioProxy(source, info, workDir)));
      }
    } else {
      const strip = await step("thumbnails", () =>
        tools.makeThumbnails(source, info, workDir, method),
      );
      result.stripBytes = strip.length;
      await step("waveform", () => tools.makeWaveform(source, info));
      const stripUrl = config.outputUrls[method];
      if (round === 1 && stripUrl) await tools.upload(stripUrl, "image/jpeg", strip);
    }
  } catch (err) {
    result.error = errorText(err);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
  return result;
}

export const benchTools = (report: BenchTools["report"]): BenchTools => ({
  download,
  probe,
  makeThumbnails,
  makeWaveform,
  makeProxy,
  makeAudioProxy,
  makeProxyLevel,
  makeProxyLevels,
  childCpuMs,
  upload,
  uploadFile,
  report,
});

export async function runBench(config: BenchRun, tools: BenchTools) {
  for (let round = 1; round <= config.rounds; round++) {
    for (const method of config.methods) {
      const result = await benchOnce(config, tools, method, round);
      console.log(JSON.stringify(result));
      await tools.report(result);
    }
  }
}
