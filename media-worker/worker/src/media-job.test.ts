import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeContainer, fakeState, flush, mediaJob, SECRET, testEnv } from "../test/fakes.ts";
import { CHECK_INTERVAL_MS, MAX_ATTEMPTS, REPORT_RETRY_MS } from "./media-job.ts";
import { SIGNATURE_HEADER, signRequest, TIMESTAMP_HEADER } from "./signature.ts";

const NOW = 1_800_000_000_000;

let calls: { url: string; headers: Record<string, string>; body: string }[];
let platformDown: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  calls = [];
  platformDown = false;
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    if (platformDown) throw new Error("connect ECONNREFUSED");
    calls.push({
      url: String(url),
      headers: init.headers as Record<string, string>,
      body: init.body as string,
    });
    return new Response("{}", { status: 200 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("MediaJob", () => {
  it("starts one container per file and runs jobs that arrive meanwhile next", async () => {
    const state = fakeState();
    const job = mediaJob(state);

    expect(await job.enqueue(["j1", "j2", "j1"])).toEqual({ started: true });
    expect(state.container.starts).toEqual([
      {
        JOB_IDS: "j1,j2",
        PLATFORM_URL: "http://host.docker.internal:3000",
        PROCESSING_HMAC_SECRET: SECRET,
      },
    ]);
    expect(state.alarm).toBe(NOW + CHECK_INTERVAL_MS);

    expect(await job.enqueue(["j2", "j3"])).toEqual({ started: false });
    expect(state.container.starts).toHaveLength(1);

    state.container.exit(0);
    await flush();
    expect(state.container.starts.map((env) => env.JOB_IDS)).toEqual(["j1,j2", "j3"]);

    state.container.exit(0);
    await flush();
    expect(state.store.size).toBe(0);
    expect(state.alarm).toBeNull();
    expect(calls).toEqual([]);
  });

  it("uses the platform address when the container needs no other", async () => {
    const state = fakeState();
    await mediaJob(state, testEnv({ CONTAINER_PLATFORM_URL: undefined })).enqueue(["j1"]);
    expect(state.container.starts[0].PLATFORM_URL).toBe("http://platform.test");
  });

  it("retries a crashed container and then marks its jobs failed", async () => {
    const state = fakeState();
    await mediaJob(state).enqueue(["j1", "j2"]);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      expect(state.container.starts).toHaveLength(attempt);
      state.container.exit(137);
      await flush();
    }

    expect(state.container.starts).toHaveLength(MAX_ATTEMPTS);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls.map((call) => [call.url, call.body])).toEqual([
      [
        "http://platform.test/api/internal/jobs/j1/complete",
        '{"status":"failed","error":"Media worker exited with code 137"}',
      ],
      [
        "http://platform.test/api/internal/jobs/j2/complete",
        '{"status":"failed","error":"Media worker exited with code 137"}',
      ],
    ]);
    for (const call of calls) {
      expect(call.headers[SIGNATURE_HEADER]).toBe(
        await signRequest(SECRET, call.headers[TIMESTAMP_HEADER], call.body),
      );
    }
    expect(state.store.size).toBe(0);
    expect(state.alarm).toBeNull();
  });

  it("stops a container that runs too long and fails its jobs without retrying", async () => {
    const state = fakeState();
    const job = mediaJob(state, testEnv({ JOB_TIMEOUT_SECONDS: "90" }));
    await job.enqueue(["j1"]);

    vi.setSystemTime(NOW + CHECK_INTERVAL_MS);
    await job.alarm();
    expect(state.container.running).toBe(true);
    expect(state.alarm).toBe(NOW + 90_000);

    vi.setSystemTime(NOW + 90_000);
    await job.alarm();
    await flush();

    expect(calls).toHaveLength(1);
    expect(state.container.running).toBe(false);
    expect(state.container.starts).toHaveLength(1);
    expect(calls.map((call) => call.body)).toEqual([
      '{"status":"failed","error":"Media worker timed out after 90 s"}',
    ]);
    expect(state.alarm).toBeNull();
  });

  it("notices a container that stopped while the object was asleep", async () => {
    const container = fakeContainer();
    const state = fakeState(container);
    await mediaJob(state).enqueue(["j1"]);
    container.running = false;

    vi.setSystemTime(NOW + CHECK_INTERVAL_MS);
    await mediaJob(state).alarm();

    expect(container.starts).toHaveLength(2);
    expect(state.store.get("run")).toMatchObject({ jobIds: ["j1"], attempt: 2 });
  });

  it("keeps reporting a failure until the platform answers", async () => {
    const state = fakeState();
    const job = mediaJob(state, testEnv({ JOB_TIMEOUT_SECONDS: "60" }));
    await job.enqueue(["j1"]);
    platformDown = true;

    vi.setSystemTime(NOW + 60_000);
    await job.alarm();
    await flush();
    expect(state.store.get("reports")).toMatchObject([{ jobIds: ["j1"], tries: 1 }]);
    expect(state.alarm).toBe(NOW + 60_000 + REPORT_RETRY_MS);

    platformDown = false;
    vi.setSystemTime(NOW + 60_000 + REPORT_RETRY_MS);
    await job.alarm();
    expect(calls).toHaveLength(1);
    expect(state.store.size).toBe(0);
    expect(state.alarm).toBeNull();
  });
});
