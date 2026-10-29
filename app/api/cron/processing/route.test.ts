import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { sweepProcessingJobs } from "@/server/modules/processing/sweep";
import { GET } from "./route";

vi.mock("@/server/modules/processing/sweep", () => ({ sweepProcessingJobs: vi.fn() }));

const CRON_SECRET = "cron-secret-for-tests-0123456789-abcdef";
const swept = vi.mocked(sweepProcessingJobs);

function call(authorization?: string) {
  const request = new NextRequest("http://localhost/api/cron/processing", {
    headers: authorization ? { authorization } : {},
  });
  return GET(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  env.CRON_SECRET = CRON_SECRET;
  swept.mockReset();
  swept.mockResolvedValue({
    enabled: true,
    cancelled: 0,
    failed: 1,
    retried: 0,
    resent: 2,
    unsent: 0,
    queuedInRunpod: 0,
    purgedRanges: 0,
  });
});

afterEach(() => {
  env.CRON_SECRET = undefined;
});

describe("GET /api/cron/processing", () => {
  it("sweeps the jobs when called with the cron secret", async () => {
    const response = await call(`Bearer ${CRON_SECRET}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      enabled: true,
      cancelled: 0,
      failed: 1,
      retried: 0,
      resent: 2,
      unsent: 0,
      queuedInRunpod: 0,
      purgedRanges: 0,
    });
    expect(swept).toHaveBeenCalledOnce();
  });

  it("refuses calls without the right secret", async () => {
    for (const authorization of [
      undefined,
      CRON_SECRET,
      "Bearer wrong",
      `Bearer ${CRON_SECRET}x`,
    ]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(swept).not.toHaveBeenCalled();
  });

  it("does not exist without a secret", async () => {
    env.CRON_SECRET = undefined;

    expect((await call(`Bearer ${CRON_SECRET}`)).status).toBe(404);
    expect(swept).not.toHaveBeenCalled();
  });
});
