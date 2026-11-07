import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { expireStaleHolds } from "@/server/modules/usage/ledger";
import { GET } from "./route";

vi.mock("@/server/modules/usage/ledger", () => ({ expireStaleHolds: vi.fn() }));

const CRON_SECRET = "cron-secret-for-tests-0123456789-abcdef";
const expired = vi.mocked(expireStaleHolds);

function call(authorization?: string) {
  const request = new NextRequest("http://localhost/api/cron/usage", {
    headers: authorization ? { authorization } : {},
  });
  return GET(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  env.CRON_SECRET = CRON_SECRET;
  expired.mockReset();
  expired.mockResolvedValue({ expired: 3, weeks: 2 });
});

afterEach(() => {
  env.CRON_SECRET = undefined;
});

describe("GET /api/cron/usage", () => {
  it("expires stale holds when called with the cron secret", async () => {
    const response = await call(`Bearer ${CRON_SECRET}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ expired: 3, weeks: 2 });
    expect(expired).toHaveBeenCalledOnce();
  });

  it("refuses calls without the right secret", async () => {
    for (const authorization of [undefined, CRON_SECRET, "Bearer wrong"]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(expired).not.toHaveBeenCalled();
  });

  it("does not exist without a secret", async () => {
    env.CRON_SECRET = undefined;

    expect((await call(`Bearer ${CRON_SECRET}`)).status).toBe(404);
    expect(expired).not.toHaveBeenCalled();
  });
});
