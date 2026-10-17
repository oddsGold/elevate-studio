import { describe, expect, it, vi } from "vitest";
import { SECRET, testEnv } from "../test/fakes.ts";
import worker from "./index.ts";
import type { Env } from "./media-job.ts";
import { signedHeaders } from "./signature.ts";

function setup() {
  const enqueue = vi.fn(async () => ({ started: true }));
  const getByName = vi.fn(() => ({ enqueue }));
  const env = { ...testEnv(), MEDIA_JOBS: { getByName } } as unknown as Env;
  const call = (request: Request) =>
    worker.fetch(request as Parameters<typeof worker.fetch>[0], env);
  return { enqueue, getByName, call };
}

async function dispatch(body: string, headers?: Record<string, string>) {
  return new Request("http://worker.test/jobs", {
    method: "POST",
    headers: headers ?? (await signedHeaders(SECRET, body)),
    body,
  });
}

describe("worker", () => {
  it("hands signed jobs to the file's own object", async () => {
    const { call, getByName, enqueue } = setup();
    const response = await call(await dispatch('{"assetId":"a1","jobIds":["j1","j2"]}'));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ started: true });
    expect(getByName).toHaveBeenCalledWith("a1");
    expect(enqueue).toHaveBeenCalledWith(["j1", "j2"]);
  });

  it("refuses unsigned or malformed dispatches", async () => {
    const { call, enqueue } = setup();
    const body = '{"assetId":"a1","jobIds":["j1"]}';

    expect((await call(await dispatch(body, {}))).status).toBe(401);
    expect((await call(await dispatch('{"assetId":"a1","jobIds":[]}'))).status).toBe(400);
    expect((await call(await dispatch('{"jobIds":["j1"]}'))).status).toBe(400);
    expect((await call(await dispatch("not json"))).status).toBe(400);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("answers only POST /jobs", async () => {
    const { call } = setup();
    expect((await call(new Request("http://worker.test/"))).status).toBe(404);
    expect((await call(new Request("http://worker.test/jobs"))).status).toBe(405);
  });
});

function benchSetup(withBench = true) {
  const start = vi.fn(async () => ({ started: true }));
  const add = vi.fn(async () => undefined);
  const events = vi.fn(async (benchId: string) => [{ benchId, machine: "standard-4" }]);
  const getByName = vi.fn(() => ({ start, add, events }));
  const env = {
    ...testEnv(),
    MEDIA_JOBS: { getByName: vi.fn() },
    ...(withBench ? { BENCH_STANDARD_1: { getByName }, BENCH_STANDARD_4: { getByName } } : {}),
  } as unknown as Env;
  const call = (request: Request) =>
    worker.fetch(request as Parameters<typeof worker.fetch>[0], env);
  return { start, add, events, getByName, call };
}

async function benchRequest(path: string, body: string, signed = true) {
  return new Request(`https://worker.test${path}`, {
    method: "POST",
    headers: signed ? await signedHeaders(SECRET, body) : {},
    body,
  });
}

const PLAN = {
  benchId: "m5-1",
  machine: "standard-4",
  file: "phone",
  sourceUrl: "https://r2.test/phone.mov",
  methods: ["seek"],
  rounds: 1,
};

describe("worker bench", () => {
  it("starts a signed plan on the machine it names, one object per file", async () => {
    const { call, getByName, start } = benchSetup();
    const response = await call(await benchRequest("/bench/start", JSON.stringify(PLAN)));

    expect(response.status).toBe(202);
    expect(getByName).toHaveBeenCalledWith("m5-1.phone");
    expect(start).toHaveBeenCalledWith(
      { ...PLAN, outputUrls: {} },
      "https://worker.test/bench/result",
    );
  });

  it("stores results from the container and returns them for one bench", async () => {
    const { call, getByName, add, events } = benchSetup();
    const result = '{"benchId":"m5-1","machine":"standard-1","round":1}';

    expect((await call(await benchRequest("/bench/result", result))).status).toBe(204);
    expect(getByName).toHaveBeenCalledWith("results");
    expect(add).toHaveBeenCalledWith(JSON.parse(result));

    const response = await call(await benchRequest("/bench/results", '{"benchId":"m5-1"}'));
    expect(response.status).toBe(200);
    expect(events).toHaveBeenCalledTimes(2);
    expect(await response.json()).toEqual({
      events: [
        { benchId: "m5-1", machine: "standard-4" },
        { benchId: "m5-1", machine: "standard-4" },
      ],
    });
  });

  it("refuses unsigned or invalid bench calls", async () => {
    const { call, start, add } = benchSetup();
    const plan = JSON.stringify(PLAN);
    expect((await call(await benchRequest("/bench/start", plan, false))).status).toBe(401);
    expect((await call(await benchRequest("/bench/start", '{"benchId":"m5-1"}'))).status).toBe(400);
    expect(
      (await call(await benchRequest("/bench/result", '{"machine":"standard-1"}'))).status,
    ).toBe(400);
    expect((await call(await benchRequest("/bench/results", "{}"))).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it("has no bench where its machines are not configured", async () => {
    const { call } = benchSetup(false);
    const plan = JSON.stringify(PLAN);
    expect((await call(await benchRequest("/bench/start", plan))).status).toBe(404);
    const results = await call(await benchRequest("/bench/results", '{"benchId":"m5-1"}'));
    expect(await results.json()).toEqual({ events: [] });
  });
});
