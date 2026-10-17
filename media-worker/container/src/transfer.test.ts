import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { uploadFile } from "./transfer.ts";

let close: (() => void) | undefined;

afterEach(() => close?.());

async function serve(status = 200) {
  const seen: { headers: IncomingMessage["headers"]; bytes: number }[] = [];
  const server = createServer(async (req, res) => {
    let bytes = 0;
    for await (const chunk of req) bytes += (chunk as Buffer).length;
    seen.push({ headers: req.headers, bytes });
    res.statusCode = status;
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () => server.close();
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/proxy.mp4`, seen };
}

describe("uploadFile", () => {
  it("streams the file with its exact length, not in chunks", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "upload-")), "proxy.mp4");
    await writeFile(file, Buffer.alloc(3_000_000, 1));
    const { url, seen } = await serve();

    await expect(uploadFile(url, "video/mp4", file)).resolves.toBe(3_000_000);

    expect(seen).toHaveLength(1);
    expect(seen[0].bytes).toBe(3_000_000);
    expect(seen[0].headers["content-length"]).toBe("3000000");
    expect(seen[0].headers["transfer-encoding"]).toBeUndefined();
    expect(seen[0].headers["content-type"]).toBe("video/mp4");
  });

  it("fails when storage refuses the file", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "upload-")), "audio.m4a");
    await writeFile(file, "aac");
    const { url } = await serve(403);

    await expect(uploadFile(url, "audio/mp4", file)).rejects.toThrow("403");
  });
});
