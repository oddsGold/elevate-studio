import { MAX_ERROR_LENGTH } from "./platform.ts";
import { benchRun, runBench, type BenchResult, type BenchTools } from "./bench.ts";

export const MAX_RUNPOD_JOBS = 10;

export type RunpodBenchOutput = {
  benchId?: string;
  machine?: string;
  file?: string;
  submittedAt?: number;
  workerStartedAt?: number;
  startedAt: number;
  finishedAt: number;
  results: BenchResult[];
  error?: string;
};

export type RunpodBenchDeps = {
  tools: (report: BenchTools["report"]) => BenchTools;
  save: (url: string, contentType: string, body: Buffer) => Promise<void>;
  workerStartedAt?: number;
  now?: () => number;
};

const field = (input: unknown, name: string) =>
  typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)[name]
    : undefined;

export function runpodJobIds(input: unknown) {
  const jobIds = field(input, "jobIds");
  if (jobIds === undefined) return null;
  if (
    !Array.isArray(jobIds) ||
    jobIds.length === 0 ||
    jobIds.length > MAX_RUNPOD_JOBS ||
    !jobIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= 64)
  ) {
    throw new Error("Job ids are invalid");
  }
  return jobIds as string[];
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH) || "Unknown error";

export async function runpodBench(input: unknown, deps: RunpodBenchDeps) {
  const now = deps.now ?? Date.now;
  const submittedAt = field(input, "submittedAt");
  const resultsUrl = field(input, "resultsUrl");
  const output: RunpodBenchOutput = {
    submittedAt: typeof submittedAt === "number" ? submittedAt : undefined,
    workerStartedAt: deps.workerStartedAt,
    startedAt: now(),
    finishedAt: 0,
    results: [],
  };
  try {
    const run = benchRun(input);
    Object.assign(output, { benchId: run.id, machine: run.machine, file: run.file });
    await runBench(
      run,
      deps.tools(async (result) => {
        output.results.push(result);
      }),
    );
  } catch (err) {
    output.error = errorText(err);
  }
  output.finishedAt = now();
  if (typeof resultsUrl === "string" && resultsUrl) {
    await deps.save(resultsUrl, "application/json", Buffer.from(JSON.stringify(output)));
  }
  return output;
}
