import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { purgeDeletedStorage } from "@/server/modules/accounts/deletion";
import { GET } from "./route";

vi.mock("@/server/modules/accounts/deletion", () => ({ purgeDeletedStorage: vi.fn() }));

const CRON_SECRET = "cron-secret-for-tests-0123456789-abcdef";
const purged = vi.mocked(purgeDeletedStorage);

function call(authorization?: string) {
  const request = new NextRequest("http://localhost/api/cron/storage", {
    headers: authorization ? { authorization } : {},
  });
  return GET(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  env.CRON_SECRET = CRON_SECRET;
  purged.mockReset();
  purged.mockResolvedValue({ prefixes: 1, failed: 0, files: 4 });
});

afterEach(() => {
  env.CRON_SECRET = undefined;
});

describe("GET /api/cron/storage", () => {
  it("purges the storage of deleted accounts when called with the cron secret", async () => {
    const response = await call(`Bearer ${CRON_SECRET}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ prefixes: 1, failed: 0, files: 4 });
    expect(purged).toHaveBeenCalledOnce();
  });

  it("refuses calls without the right secret", async () => {
    for (const authorization of [undefined, CRON_SECRET, "Bearer wrong"]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(purged).not.toHaveBeenCalled();
  });
});
