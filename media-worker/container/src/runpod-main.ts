import { readFile, writeFile } from "node:fs/promises";
import { jobTools, runJobs } from "./jobs.ts";
import { platformClient } from "./platform.ts";
import { runpodJobIds } from "./runpod.ts";

const [inputFile, outputFile] = process.argv.slice(2);

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

try {
  if (!inputFile || !outputFile)
    throw new Error("Usage: runpod-main.ts <input.json> <output.json>");
  const input: unknown = JSON.parse(await readFile(inputFile, "utf8"));
  const output = await runJobs(
    runpodJobIds(input),
    jobTools(platformClient(required("PLATFORM_URL"), required("PROCESSING_HMAC_SECRET"))),
  );
  await writeFile(outputFile, JSON.stringify(output));
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
