import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { download, upload, uploadFile } from "./transfer.ts";

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
type Seen = { headers: IncomingMessage["headers"] };

const NO_WAIT = [0, 0, 0];

let close: (() => void) | undefined;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  close?.();
  vi.restoreAllMocks();
});

async function serveEach(...handlers: Handler[]) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    const handler = handlers[Math.min(seen.length, handlers.length - 1)];
    seen.push({ headers: req.headers });
    await handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () => {
    server.closeAllConnections();
    server.close();
  };
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/file`, seen };
}

const serve = (status = 200) => serveEach(accept(status));

function accept(status = 200): Handler {
  return async (req, res) => {
    await new Promise((resolve) => req.resume().on("end", resolve));
    res.statusCode = status;
    res.end();
  };
}

const answer =
  (status: number): Handler =>
  (_req, res) => {
    res.statusCode = status;
    res.end();
  };

const dropRequest: Handler = (req) => {
  req.once("data", () => req.socket.destroy());
};

function sendFile(
  data: Buffer,
  options: { cutAfter?: number; ignoreRange?: boolean } = {},
): Handler {
  return (req, res) => {
    const asked = options.ignoreRange ? null : req.headers.range?.match(/^bytes=(\d+)-$/);
    const start = asked ? Number(asked[1]) : 0;
    const part = data.subarray(start);
    res.writeHead(asked ? 206 : 200, {
      "content-length": part.length,
      ...(asked ? { "content-range": `bytes ${start}-${data.length - 1}/${data.length}` } : {}),
    });
    if (options.cutAfter === undefined) {
      res.end(part);
      return;
    }
    res.write(part.subarray(0, options.cutAfter), () => res.socket?.destroy());
  };
}

const target = async () => join(await mkdtemp(join(tmpdir(), "download-")), "source");

describe("download", () => {
  it("saves the original as it is", async () => {
    const data = randomBytes(2_000_000);
    const file = await target();
    const { url, seen } = await serveEach(sendFile(data));

    await download(url, file, NO_WAIT);

    expect((await readFile(file)).equals(data)).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0].headers.range).toBeUndefined();
  });

  it("goes on from where the connection broke", async () => {
    const data = randomBytes(5_000_000);
    const file = await target();
    const { url, seen } = await serveEach(sendFile(data, { cutAfter: 3_000_000 }), sendFile(data));

    await download(url, file, NO_WAIT);

    expect((await readFile(file)).equals(data)).toBe(true);
    expect(seen).toHaveLength(2);
    const resumedAt = Number(seen[1].headers.range?.match(/^bytes=(\d+)-$/)?.[1]);
    expect(resumedAt).toBeGreaterThan(0);
    expect(resumedAt).toBeLessThanOrEqual(3_000_000);
  });

  it("starts over when storage ignores the range", async () => {
    const data = randomBytes(3_000_000);
    const file = await target();
    const { url, seen } = await serveEach(
      sendFile(data, { cutAfter: 1_000_000 }),
      sendFile(data, { ignoreRange: true }),
    );

    await download(url, file, NO_WAIT);

    expect((await readFile(file)).equals(data)).toBe(true);
    expect(seen).toHaveLength(2);
  });

  it("tries again when storage fails for a moment", async () => {
    const data = randomBytes(100_000);
    const file = await target();
    const { url, seen } = await serveEach(answer(503), answer(429), sendFile(data));

    await download(url, file, NO_WAIT);

    expect((await readFile(file)).equals(data)).toBe(true);
    expect(seen).toHaveLength(3);
  });

  it("does not try again when the link is refused", async () => {
    const { url, seen } = await serveEach(answer(403));

    await expect(download(url, await target(), NO_WAIT)).rejects.toThrow("403");
    expect(seen).toHaveLength(1);
  });

  it("gives up after three more tries", async () => {
    const { url, seen } = await serveEach(answer(503));

    await expect(download(url, await target(), NO_WAIT)).rejects.toThrow("503");
    expect(seen).toHaveLength(4);
  });
});

describe("uploadFile", () => {
  it("streams the file with its exact length, not in chunks", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "upload-")), "proxy.mp4");
    await writeFile(file, Buffer.alloc(3_000_000, 1));
    const { url, seen } = await serve();

    await expect(uploadFile(url, "video/mp4", file)).resolves.toBe(3_000_000);

    expect(seen).toHaveLength(1);
    expect(seen[0].headers["content-length"]).toBe("3000000");
    expect(seen[0].headers["transfer-encoding"]).toBeUndefined();
    expect(seen[0].headers["content-type"]).toBe("video/mp4");
  });

  it("sends the whole file again when the connection breaks", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "upload-")), "proxy.mp4");
    await writeFile(file, Buffer.alloc(3_000_000, 1));
    let received = 0;
    const { url, seen } = await serveEach(dropRequest, answer(500), async (req, res) => {
      for await (const chunk of req) received += (chunk as Buffer).length;
      res.end();
    });

    await expect(uploadFile(url, "video/mp4", file, NO_WAIT)).resolves.toBe(3_000_000);

    expect(seen).toHaveLength(3);
    expect(received).toBe(3_000_000);
  });

  it("fails when storage refuses the file", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "upload-")), "audio.m4a");
    await writeFile(file, "aac");
    const { url, seen } = await serve(403);

    await expect(uploadFile(url, "audio/mp4", file, NO_WAIT)).rejects.toThrow("403");
    expect(seen).toHaveLength(1);
  });
});

describe("upload", () => {
  it("tries again when storage fails for a moment", async () => {
    const { url, seen } = await serveEach(answer(502), accept());

    await upload(url, "image/jpeg", Buffer.from("jpg"), NO_WAIT);

    expect(seen).toHaveLength(2);
  });
});
