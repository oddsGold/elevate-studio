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
