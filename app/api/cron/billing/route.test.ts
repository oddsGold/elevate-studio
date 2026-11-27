import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { chargeDueChanges } from "@/server/modules/billing/plan-change";
import { expireUsageResets } from "@/server/modules/billing/usage-reset";
import { GET } from "./route";

vi.mock("@/server/modules/billing/plan-change", () => ({ chargeDueChanges: vi.fn() }));
vi.mock("@/server/modules/billing/usage-reset", () => ({ expireUsageResets: vi.fn() }));

const CRON_SECRET = "cron-secret-for-tests-0123456789-abcdef";
const charged = vi.mocked(chargeDueChanges);
const expired = vi.mocked(expireUsageResets);

function call(authorization?: string) {
  const request = new NextRequest("http://localhost/api/cron/billing", {
    headers: authorization ? { authorization } : {},
  });
  return GET(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  env.CRON_SECRET = CRON_SECRET;
  charged.mockReset();
  charged.mockResolvedValue({ checked: 1, results: { sub_1: "changed" } });
  expired.mockReset();
  expired.mockResolvedValue({ expired: 2 });
});

afterEach(() => {
  env.CRON_SECRET = undefined;
});

describe("GET /api/cron/billing", () => {
  it("charges the plan changes that are due and expires old resets", async () => {
    const response = await call(`Bearer ${CRON_SECRET}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 1,
      results: { sub_1: "changed" },
      resets: { expired: 2 },
    });
    expect(charged).toHaveBeenCalledOnce();
    expect(expired).toHaveBeenCalledOnce();
  });

  it("refuses calls without the right secret", async () => {
    for (const authorization of [undefined, CRON_SECRET, "Bearer wrong"]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(charged).not.toHaveBeenCalled();
    expect(expired).not.toHaveBeenCalled();
  });
});
