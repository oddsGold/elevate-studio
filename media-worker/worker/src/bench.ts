import { DurableObject } from "cloudflare:workers";
import type { Env } from "./media-job.ts";

export const BENCH_MACHINES = {
  "standard-1": "BENCH_STANDARD_1",
  "standard-2": "BENCH_STANDARD_2",
  "standard-4": "BENCH_STANDARD_4",
} as const;
export type BenchMachine = keyof typeof BENCH_MACHINES;

const PROXY_LEVELS = ["high", "medium", "low"];
export const BENCH_OUTPUTS: Record<string, string[]> = {
  full: ["full"],
  seek: ["seek"],
  keyframe: ["keyframe"],
  proxy: ["proxy", "audio"],
  proxy3: [...PROXY_LEVELS, "audio"].map((name) => `proxy3-${name}`),
  "proxy3-separate": [...PROXY_LEVELS, "audio"].map((name) => `proxy3-separate-${name}`),
};
export const MAX_BENCH_ROUNDS = 5;
export const BENCH_TIMEOUT_MS = 3 * 60 * 60 * 1000;
export const MAX_BENCH_EVENT_BYTES = 8192;
export const RESULTS_OBJECT = "results";

export type BenchPlan = {
  benchId: string;
  machine: BenchMachine;
  file: string;
  sourceUrl: string;
  methods: string[];
  rounds: number;
  outputUrls: Record<string, string>;
};

export type BenchEvent = { benchId: string; machine: BenchMachine; [key: string]: unknown };

const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value);

const isHttps = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

export const isBenchMachine = (value: unknown): value is BenchMachine =>
  typeof value === "string" && Object.hasOwn(BENCH_MACHINES, value);

function parseJson(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseBenchPlan(raw: string): BenchPlan | null {
  const input = parseJson(raw);
  if (!input) return null;
  const { benchId, machine, file, sourceUrl, methods, rounds, outputUrls = {} } = input;
  if (!isId(benchId) || !isBenchMachine(machine) || !isId(file) || !isHttps(sourceUrl)) {
    return null;
  }
  if (
    !Array.isArray(methods) ||
    methods.length === 0 ||
    new Set(methods).size !== methods.length ||
    !methods.every((method) => typeof method === "string" && Object.hasOwn(BENCH_OUTPUTS, method))
  ) {
    return null;
  }
  if (
    !Number.isInteger(rounds) ||
    (rounds as number) < 1 ||
    (rounds as number) > MAX_BENCH_ROUNDS
  ) {
    return null;
  }
  if (!outputUrls || typeof outputUrls !== "object" || Array.isArray(outputUrls)) return null;
  const outputs = Object.entries(outputUrls);
  const named = (methods as string[]).flatMap((method) => BENCH_OUTPUTS[method]);
  if (!outputs.every(([name, url]) => named.includes(name) && isHttps(url))) return null;
  return {
    benchId,
    machine,
    file,
    sourceUrl,
    methods: methods as string[],
    rounds: rounds as number,
    outputUrls: Object.fromEntries(outputs) as Record<string, string>,
  };
}

export function parseBenchEvent(raw: string): BenchEvent | null {
  if (raw.length > MAX_BENCH_EVENT_BYTES) return null;
  const input = parseJson(raw);
  if (!input || !isId(input.benchId) || !isBenchMachine(input.machine)) return null;
  return input as BenchEvent;
}

export function parseBenchQuery(raw: string) {
  const input = parseJson(raw);
  return input && isId(input.benchId) ? input.benchId : null;
}

export function benchObject(env: Env, machine: BenchMachine) {
  return env[BENCH_MACHINES[machine]];
}

const failureText = (err: unknown) => {
  const exitCode = (err as { exitCode?: unknown } | null)?.exitCode;
  if (typeof exitCode === "number") return `Bench container exited with code ${exitCode}`;
  return err instanceof Error && err.message ? err.message : "Bench container failed";
};

export class BenchJob extends DurableObject<Env> {
  private get container() {
    const container = this.ctx.container;
    if (!container) throw new Error("Container is not configured");
    return container;
  }

  async start(plan: BenchPlan, resultsUrl: string) {
    if (this.container.running) return { started: false };
    await this.ctx.storage.put("plan", plan);
    this.container.start({
      enableInternet: true,
      env: {
        BENCH_ID: plan.benchId,
        BENCH_MACHINE: plan.machine,
        BENCH_FILE: plan.file,
        BENCH_SOURCE_URL: plan.sourceUrl,
        BENCH_METHODS: plan.methods.join(","),
        BENCH_ROUNDS: String(plan.rounds),
        BENCH_OUTPUT_URLS: JSON.stringify(plan.outputUrls),
        BENCH_RESULTS_URL: resultsUrl,
        PROCESSING_HMAC_SECRET: this.env.PROCESSING_HMAC_SECRET,
      },
    });
    await this.record(plan, { status: "started" });
    await this.ctx.storage.setAlarm(Date.now() + BENCH_TIMEOUT_MS);
    this.ctx.waitUntil(
      this.container.monitor().then(
        () => this.exit({ status: "finished" }),
        (err: unknown) => this.exit({ status: "failed", error: failureText(err) }),
      ),
    );
    return { started: true };
  }

  async alarm() {
    if (!this.container.running) return;
    const error = new Error(`Bench timed out after ${BENCH_TIMEOUT_MS / 60_000} min`);
    try {
      await this.container.destroy(error);
    } catch (err) {
      console.error("Bench container could not be stopped", err);
    }
  }

  async add(event: BenchEvent) {
    const key = `events:${event.benchId}`;
    const events = (await this.ctx.storage.get<BenchEvent[]>(key)) ?? [];
    events.push({ ...event, receivedAt: new Date().toISOString() });
    await this.ctx.storage.put(key, events);
  }

  async events(benchId: string) {
    return (await this.ctx.storage.get<BenchEvent[]>(`events:${benchId}`)) ?? [];
  }

  private async exit(outcome: Record<string, unknown>) {
    await this.ctx.storage.deleteAlarm();
    const plan = await this.ctx.storage.get<BenchPlan>("plan");
    if (plan) await this.record(plan, outcome);
  }

  private record(plan: BenchPlan, outcome: Record<string, unknown>) {
    return benchObject(this.env, plan.machine)!
      .getByName(RESULTS_OBJECT)
      .add({ benchId: plan.benchId, machine: plan.machine, file: plan.file, ...outcome });
  }
}

export class BenchStandard1 extends BenchJob {}
export class BenchStandard2 extends BenchJob {}
export class BenchStandard4 extends BenchJob {}
