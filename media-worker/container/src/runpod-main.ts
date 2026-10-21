import { readFile, writeFile } from "node:fs/promises";
import { benchTools } from "./bench.ts";
import { jobTools, runJobs } from "./jobs.ts";
import { platformClient } from "./platform.ts";
import { runpodBench, runpodJobIds } from "./runpod.ts";
import { upload } from "./transfer.ts";

const [inputFile, outputFile] = process.argv.slice(2);
const workerStartedAt = Number(process.env.BENCH_WORKER_STARTED_AT) || undefined;

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

try {
  if (!inputFile || !outputFile)
    throw new Error("Usage: runpod-main.ts <input.json> <output.json>");
  const input: unknown = JSON.parse(await readFile(inputFile, "utf8"));
  const jobIds = runpodJobIds(input);
  const output = jobIds
    ? await runJobs(
        jobIds,
        jobTools(platformClient(required("PLATFORM_URL"), required("PROCESSING_HMAC_SECRET"))),
      )
    : await runpodBench(input, { tools: benchTools, save: upload, workerStartedAt });
  await writeFile(outputFile, JSON.stringify(output));
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
