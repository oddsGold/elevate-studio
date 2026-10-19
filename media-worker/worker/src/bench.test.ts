import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeState, flush, SECRET, testEnv } from "../test/fakes.ts";
import {
  BENCH_TIMEOUT_MS,
  BenchJob,
  MAX_BENCH_EVENT_BYTES,
  parseBenchEvent,
  parseBenchPlan,
  parseBenchQuery,
  type BenchPlan,
} from "./bench.ts";
import type { Env } from "./media-job.ts";

const NOW = 1_800_000_000_000;

const PLAN: BenchPlan = {
  benchId: "m5-1",
  machine: "standard-2",
  file: "phone",
  sourceUrl: "https://r2.test/bench/phone.mov?sig=1",
  methods: ["full", "keyframe"],
  rounds: 3,
  outputUrls: { keyframe: "https://r2.test/bench/strip.jpg?sig=2" },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => vi.useRealTimers());

describe("parseBenchPlan", () => {
  it("accepts a complete plan", () => {
    expect(parseBenchPlan(JSON.stringify(PLAN))).toEqual(PLAN);
    const { outputUrls, ...withoutOutputs } = PLAN;
    void outputUrls;
    expect(parseBenchPlan(JSON.stringify(withoutOutputs))?.outputUrls).toEqual({});
  });

  it("accepts the proxy method with proxy and audio outputs", () => {
    const plan = {
      ...PLAN,
      methods: ["proxy"],
      outputUrls: { proxy: "https://r2.test/p.mp4", audio: "https://r2.test/a.m4a" },
    };
    expect(parseBenchPlan(JSON.stringify(plan))).toEqual(plan);
  });

  it("accepts the three-level proxy methods with an output per level and audio", () => {
    const plan = {
      ...PLAN,
      methods: ["proxy3", "proxy3-separate"],
      outputUrls: {
        "proxy3-high": "https://r2.test/h.mp4",
        "proxy3-separate-low": "https://r2.test/l.mp4",
        "proxy3-audio": "https://r2.test/a.m4a",
      },
    };
    expect(parseBenchPlan(JSON.stringify(plan))).toEqual(plan);
  });

  it.each([
    ["an unknown machine", { machine: "standard-3" }],
    ["a plain http source", { sourceUrl: "http://r2.test/x" }],
    ["an unknown method", { methods: ["full", "fast"] }],
    ["a repeated method", { methods: ["full", "full"] }],
    ["no methods", { methods: [] }],
    ["too many rounds", { rounds: 6 }],
    ["a fractional round count", { rounds: 1.5 }],
    ["a strip for a method that does not run", { outputUrls: { seek: "https://r2.test/s" } }],
    ["an audio output without the proxy method", { outputUrls: { audio: "https://r2.test/a" } }],
    ["a level output without its method", { outputUrls: { "proxy3-high": "https://r2.test/h" } }],
    ["an inherited name as a method", { methods: ["toString"] }],
    ["a file name with a slash", { file: "a/b" }],
  ])("refuses %s", (_name, change) => {
    expect(parseBenchPlan(JSON.stringify({ ...PLAN, ...change }))).toBeNull();
  });

  it("refuses broken JSON", () => {
    expect(parseBenchPlan("not json")).toBeNull();
    expect(parseBenchPlan("[]")).toBeNull();
  });
});

describe("parseBenchEvent", () => {
  it("takes results that name a bench and a known machine", () => {
    const event = { benchId: "m5-1", machine: "standard-4", method: "seek", timings: {} };
    expect(parseBenchEvent(JSON.stringify(event))).toEqual(event);
    expect(parseBenchEvent(JSON.stringify({ ...event, machine: "big" }))).toBeNull();
    expect(parseBenchEvent(JSON.stringify({ ...event, benchId: "" }))).toBeNull();
    expect(parseBenchEvent(" ".repeat(MAX_BENCH_EVENT_BYTES + 1))).toBeNull();
  });
});

describe("parseBenchQuery", () => {
  it("reads the bench id", () => {
    expect(parseBenchQuery('{"benchId":"m5-1"}')).toBe("m5-1");
    expect(parseBenchQuery("{}")).toBeNull();
  });
});

function benchSetup() {
  const resultsState = fakeState();
  const runnerState = fakeState();
  const env = {} as Env;
  Object.assign(env, testEnv(), {
    BENCH_STANDARD_2: { getByName: () => results },
  });
  const results = new BenchJob(resultsState as unknown as DurableObjectState, env);
  const runner = new BenchJob(runnerState as unknown as DurableObjectState, env);
  return { runner, runnerState, results };
}

describe("BenchJob", () => {
  it("starts the container with the plan and records start and finish", async () => {
    const { runner, runnerState, results } = benchSetup();

    expect(await runner.start(PLAN, "https://worker.test/bench/result")).toEqual({
      started: true,
    });
    expect(runnerState.container.starts).toEqual([
      {
        BENCH_ID: "m5-1",
        BENCH_MACHINE: "standard-2",
        BENCH_FILE: "phone",
        BENCH_SOURCE_URL: PLAN.sourceUrl,
        BENCH_METHODS: "full,keyframe",
        BENCH_ROUNDS: "3",
        BENCH_OUTPUT_URLS: JSON.stringify(PLAN.outputUrls),
        BENCH_RESULTS_URL: "https://worker.test/bench/result",
        PROCESSING_HMAC_SECRET: SECRET,
      },
    ]);
    expect(runnerState.alarm).toBe(NOW + BENCH_TIMEOUT_MS);
    expect(await runner.start(PLAN, "https://worker.test/bench/result")).toEqual({
      started: false,
    });

    runnerState.container.exit(0);
    await flush();
    await flush();

    expect((await results.events("m5-1")).map((event) => event.status)).toEqual([
      "started",
      "finished",
    ]);
    expect(runnerState.alarm).toBeNull();
  });

  it("records a crash with its exit code", async () => {
    const { runner, runnerState, results } = benchSetup();
    await runner.start(PLAN, "https://worker.test/bench/result");

    runnerState.container.exit(137);
    await flush();
    await flush();

    expect((await results.events("m5-1")).at(-1)).toMatchObject({
      file: "phone",
      status: "failed",
      error: "Bench container exited with code 137",
    });
  });

  it("stops a container that runs past the time limit", async () => {
    const { runner, runnerState, results } = benchSetup();
    await runner.start(PLAN, "https://worker.test/bench/result");

    await runner.alarm();
    await flush();
    await flush();

    expect(runnerState.container.running).toBe(false);
    expect((await results.events("m5-1")).at(-1)).toMatchObject({
      status: "failed",
      error: "Bench timed out after 180 min",
    });
  });

  it("keeps results per bench", async () => {
    const { results } = benchSetup();
    await results.add({ benchId: "m5-1", machine: "standard-2", round: 1 });
    await results.add({ benchId: "m5-2", machine: "standard-2", round: 1 });

    expect(await results.events("m5-1")).toEqual([
      { benchId: "m5-1", machine: "standard-2", round: 1, receivedAt: new Date(NOW).toISOString() },
    ]);
    expect(await results.events("nope")).toEqual([]);
  });
});
