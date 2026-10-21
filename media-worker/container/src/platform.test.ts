import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { platformClient, SIGNATURE_HEADER, signRequest, TIMESTAMP_HEADER } from "./platform.ts";

const SECRET = "s".repeat(32);

type Seen = { url?: string; headers: IncomingMessage["headers"]; body: string };

let close: (() => void) | undefined;

afterEach(() => close?.());

async function serve(statuses: number[]) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ url: req.url, headers: req.headers, body });
    res.statusCode = statuses[seen.length - 1] ?? 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () => server.close();
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

describe("signRequest", () => {
  it("signs the same way as the platform", () => {
    expect(signRequest(SECRET, "1800000000", '{"status":"succeeded"}')).toBe(
      "93093214a6bbc7d6a56167fbe6829eaf77420f85177999fa9a103711d8f307f8",
    );
  });
});

describe("platformClient", () => {
  it("sends signed claim and complete calls", async () => {
    const { url, seen } = await serve([]);
    const platform = platformClient(url, SECRET, 1);

    await platform.claim(["j1", "j2"]);
    await platform.complete("j1", { status: "failed", error: "no audio" });

    expect(seen.map((call) => [call.url, call.body])).toEqual([
      ["/api/internal/jobs/claim", '{"jobIds":["j1","j2"]}'],
      ["/api/internal/jobs/j1/complete", '{"status":"failed","error":"no audio"}'],
    ]);
    for (const call of seen) {
      const timestamp = call.headers[TIMESTAMP_HEADER] as string;
      expect(Math.abs(Number(timestamp) - Date.now() / 1000)).toBeLessThan(5);
      expect(call.headers[SIGNATURE_HEADER]).toBe(signRequest(SECRET, timestamp, call.body));
    }
  });

  it("retries server errors but not refusals", async () => {
    const flaky = await serve([503, 502]);
    await expect(platformClient(flaky.url, SECRET, 1).claim(["j1"])).resolves.toEqual({ ok: true });
    expect(flaky.seen).toHaveLength(3);
    close?.();

    const refused = await serve([422]);
    await expect(
      platformClient(refused.url, SECRET, 1).complete("j1", { status: "succeeded" }),
    ).rejects.toThrow("answered 422");
    expect(refused.seen).toHaveLength(1);
  });

  it("sends heartbeats once and never throws", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { url, seen } = await serve([404]);

    await expect(platformClient(url, SECRET, 1).heartbeat(["j1"])).resolves.toBeUndefined();

    expect(seen.map((call) => [call.url, call.body])).toEqual([
      ["/api/internal/jobs/heartbeat", '{"jobIds":["j1"]}'],
    ]);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });
});
