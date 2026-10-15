import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { dispatchJobs, mediaWorkerConfigured } from "./dispatch";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyProcessingRequest } from "./signature";

const SECRET = "processing-secret-for-tests-0123456789";

let calls: { url: string; headers: Record<string, string>; body: string; signal: unknown }[];
let answer: (body: { assetId: string }) => Response | Promise<Response>;

const job = (id: string, assetId = "a1") => ({ id, assetId, type: "WAVEFORM" as const });

beforeEach(() => {
  env.PROCESSING_HMAC_SECRET = SECRET;
  env.MEDIA_WORKER_URL = "https://media.example.test";
  calls = [];
  answer = () => Response.json({ started: true }, { status: 202 });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body as string;
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body,
      signal: init.signal,
    });
    return answer(JSON.parse(body));
  });
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.MEDIA_WORKER_URL = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("dispatchJobs", () => {
  it("sends each file's jobs to the worker in one signed call", async () => {
    const sent = await dispatchJobs([job("j1"), job("j2"), job("j3", "a2"), job("j1")]);

    expect(sent.sort()).toEqual(["j1", "j2", "j3"]);
    expect(calls.map((call) => [call.url, call.body])).toEqual([
      ["https://media.example.test/jobs", '{"assetId":"a1","jobIds":["j1","j2"]}'],
      ["https://media.example.test/jobs", '{"assetId":"a2","jobIds":["j3"]}'],
    ]);
    for (const call of calls) {
      expect(
        verifyProcessingRequest({
          secret: SECRET,
          timestamp: call.headers[TIMESTAMP_HEADER],
          signature: call.headers[SIGNATURE_HEADER],
          body: call.body,
        }),
      ).toBe(true);
      expect(call.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("splits a file's jobs into calls the worker accepts", async () => {
    const jobs = Array.from({ length: 12 }, (_, i) => job(`j${i}`));

    await dispatchJobs(jobs);

    expect(calls.map((call) => JSON.parse(call.body).jobIds.length)).toEqual([10, 2]);
  });

  it("reports only the jobs the worker took and logs the rest", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = ({ assetId }) => {
      if (assetId === "a2") return Response.json({ error: "Unauthorized" }, { status: 401 });
      if (assetId === "a3") throw new Error("connect ECONNREFUSED");
      return Response.json({ started: true }, { status: 202 });
    };

    const sent = await dispatchJobs([job("j1"), job("j2", "a2"), job("j3", "a3")]);

    expect(sent).toEqual(["j1"]);
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the worker is not set up", async () => {
    env.MEDIA_WORKER_URL = undefined;

    expect(mediaWorkerConfigured()).toBe(false);
    expect(await dispatchJobs([job("j1")])).toEqual([]);
    expect(calls).toEqual([]);
  });
});
