import { describe, expect, it } from "vitest";
import {
  SIGNATURE_HEADER,
  signedHeaders,
  signRequest,
  TIMESTAMP_HEADER,
  verifyRequest,
} from "./signature.ts";

const SECRET = "s".repeat(32);
const NOW = 1_800_000_000_000;

describe("signRequest", () => {
  it("signs the same way as the platform", async () => {
    expect(await signRequest(SECRET, "1800000000", '{"status":"succeeded"}')).toBe(
      "93093214a6bbc7d6a56167fbe6829eaf77420f85177999fa9a103711d8f307f8",
    );
  });
});

describe("verifyRequest", () => {
  const body = '{"assetId":"a1","jobIds":["j1"]}';

  async function check(overrides: Partial<Parameters<typeof verifyRequest>[0]> = {}) {
    const headers = await signedHeaders(SECRET, body, NOW);
    return verifyRequest({
      secret: SECRET,
      timestamp: headers[TIMESTAMP_HEADER],
      signature: headers[SIGNATURE_HEADER],
      body,
      now: NOW,
      ...overrides,
    });
  }

  it("accepts a fresh signature", async () => {
    expect(await check()).toBe(true);
  });

  it("rejects a changed body, another secret, or a stale timestamp", async () => {
    expect(await check({ body: body.replace("j1", "j2") })).toBe(false);
    expect(await check({ secret: "x".repeat(32) })).toBe(false);
    expect(await check({ now: NOW + 301_000 })).toBe(false);
  });

  it("rejects missing or malformed headers", async () => {
    expect(await check({ timestamp: null })).toBe(false);
    expect(await check({ signature: "abc" })).toBe(false);
    expect(await check({ timestamp: "soon" })).toBe(false);
  });
});
