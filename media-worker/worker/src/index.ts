import {
  BENCH_MACHINES,
  BenchStandard1,
  BenchStandard2,
  BenchStandard4,
  benchObject,
  parseBenchEvent,
  parseBenchPlan,
  parseBenchQuery,
  RESULTS_OBJECT,
  type BenchMachine,
} from "./bench.ts";
import { MediaJob, type Env } from "./media-job.ts";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyRequest } from "./signature.ts";

export { BenchStandard1, BenchStandard2, BenchStandard4, MediaJob };

const MAX_JOBS_PER_REQUEST = 10;
const ROUTES = ["/jobs", "/bench/start", "/bench/result", "/bench/results"];

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 64;

function parseDispatch(raw: string) {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return null;
  }
  const { assetId, jobIds } = (input ?? {}) as { assetId?: unknown; jobIds?: unknown };
  if (!isId(assetId) || !Array.isArray(jobIds)) return null;
  if (jobIds.length === 0 || jobIds.length > MAX_JOBS_PER_REQUEST || !jobIds.every(isId)) {
    return null;
  }
  return { assetId, jobIds: jobIds as string[] };
}

const error = (message: string, status: number) => Response.json({ error: message }, { status });

async function bench(pathname: string, origin: string, body: string, env: Env) {
  if (pathname === "/bench/start") {
    const plan = parseBenchPlan(body);
    if (!plan) return error("Invalid bench plan", 400);
    const machines = benchObject(env, plan.machine);
    if (!machines) return error("Not found", 404);
    const result = await machines
      .getByName(`${plan.benchId}.${plan.file}`)
      .start(plan, `${origin}/bench/result`);
    return Response.json(result, { status: 202 });
  }
  if (pathname === "/bench/result") {
    const event = parseBenchEvent(body);
    if (!event) return error("Invalid bench result", 400);
    const machines = benchObject(env, event.machine);
    if (!machines) return error("Not found", 404);
    await machines.getByName(RESULTS_OBJECT).add(event);
    return new Response(null, { status: 204 });
  }
  const benchId = parseBenchQuery(body);
  if (!benchId) return error("Invalid bench query", 400);
  const events: unknown[] = [];
  for (const machine of Object.keys(BENCH_MACHINES) as BenchMachine[]) {
    const machines = benchObject(env, machine);
    if (!machines) continue;
    const stored = (await machines.getByName(RESULTS_OBJECT).events(benchId)) as unknown[];
    events.push(...stored);
  }
  return Response.json({ events });
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    if (!ROUTES.includes(pathname) || !env.PROCESSING_HMAC_SECRET) return error("Not found", 404);
    if (request.method !== "POST") return error("Method not allowed", 405);

    const body = await request.text();
    const signed = await verifyRequest({
      secret: env.PROCESSING_HMAC_SECRET,
      timestamp: request.headers.get(TIMESTAMP_HEADER),
      signature: request.headers.get(SIGNATURE_HEADER),
      body,
    });
    if (!signed) return error("Unauthorized", 401);

    if (pathname !== "/jobs") return bench(pathname, origin, body, env);

    const dispatch = parseDispatch(body);
    if (!dispatch) return error("Invalid job dispatch", 400);

    const result = await env.MEDIA_JOBS.getByName(dispatch.assetId).enqueue(dispatch.jobIds);
    return Response.json(result, { status: 202 });
  },
} satisfies ExportedHandler<Env>;
