import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/server/env";
import { purgeDeletedStorage } from "@/server/modules/accounts/deletion";
import { deleteFilesOfEndedAccess } from "@/server/modules/retention";
import { GET } from "./route";

vi.mock("@/server/modules/accounts/deletion", () => ({ purgeDeletedStorage: vi.fn() }));
vi.mock("@/server/modules/retention", () => ({ deleteFilesOfEndedAccess: vi.fn() }));

const CRON_SECRET = "cron-secret-for-tests-0123456789-abcdef";
const purged = vi.mocked(purgeDeletedStorage);
const endedAccess = vi.mocked(deleteFilesOfEndedAccess);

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
  endedAccess.mockReset();
  endedAccess.mockResolvedValue({ warned: 2, deleted: 1, failed: 0 });
});

afterEach(() => {
  env.CRON_SECRET = undefined;
});

describe("GET /api/cron/storage", () => {
  it("purges deleted accounts and deletes files after access ended, with the cron secret", async () => {
    const response = await call(`Bearer ${CRON_SECRET}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      purged: { prefixes: 1, failed: 0, files: 4 },
      endedAccess: { warned: 2, deleted: 1, failed: 0 },
    });
    expect(purged).toHaveBeenCalledOnce();
    expect(endedAccess).toHaveBeenCalledOnce();
  });

  it("refuses calls without the right secret", async () => {
    for (const authorization of [undefined, CRON_SECRET, "Bearer wrong"]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(purged).not.toHaveBeenCalled();
    expect(endedAccess).not.toHaveBeenCalled();
  });
});
