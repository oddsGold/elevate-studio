import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { recordDailyStats } from "@/server/modules/stats";
import { GET } from "./route";

vi.mock("@/server/modules/stats", () => ({ recordDailyStats: vi.fn() }));

const CRON_SECRET = "cron-secret-for-tests-0123456789-abcdef";
const recorded = vi.mocked(recordDailyStats);

function call(authorization?: string) {
  const request = new NextRequest("http://localhost/api/cron/stats", {
    headers: authorization ? { authorization } : {},
  });
  return GET(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  env.CRON_SECRET = CRON_SECRET;
  recorded.mockReset();
  recorded.mockResolvedValue({ day: "2026-12-08", users: 5, storageBytes: "1000" });
});

afterEach(() => {
  env.CRON_SECRET = undefined;
});

describe("GET /api/cron/stats", () => {
  it("records the day's numbers when called with the cron secret", async () => {
    const response = await call(`Bearer ${CRON_SECRET}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ day: "2026-12-08", users: 5, storageBytes: "1000" });
    expect(recorded).toHaveBeenCalledOnce();
  });

  it("refuses calls without the right secret", async () => {
    for (const authorization of [undefined, CRON_SECRET, "Bearer wrong"]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(recorded).not.toHaveBeenCalled();
  });

  it("does not exist without a secret", async () => {
    env.CRON_SECRET = undefined;

    expect((await call(`Bearer ${CRON_SECRET}`)).status).toBe(404);
    expect(recorded).not.toHaveBeenCalled();
  });
});
