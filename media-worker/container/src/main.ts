import { benchConfig, benchReporter, benchTools, runBench } from "./bench.ts";
import { jobTools, runJobs } from "./jobs.ts";
import { platformClient } from "./platform.ts";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function main() {
  const jobIds = required("JOB_IDS").split(",").filter(Boolean);
  const platform = platformClient(required("PLATFORM_URL"), required("PROCESSING_HMAC_SECRET"));
  console.log(JSON.stringify(await runJobs(jobIds, jobTools(platform))));
}

const bench = benchConfig(process.env);

(bench ? runBench(bench, benchTools(benchReporter(bench.resultsUrl, bench.secret))) : main()).catch(
  (err) => {
    console.error(err);
    process.exitCode = 1;
  },
);
