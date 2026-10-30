import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { setTimeout as sleep } from "node:timers/promises";

export const RETRY_DELAYS_MS = [5_000, 15_000, 30_000];

const LOCAL_ERRORS = new Set(["ENOSPC", "EACCES", "EROFS", "EISDIR"]);

class TransferError extends Error {
  readonly retry: boolean;

  constructor(message: string, retry: boolean) {
    super(message);
    this.retry = retry;
  }
}

const retryable = (status: number) => status >= 500 || status === 429;

function worthRetrying(err: unknown) {
  if (err instanceof TransferError) return err.retry;
  return !LOCAL_ERRORS.has((err as NodeJS.ErrnoException).code ?? "");
}

async function withRetries<T>(what: string, delaysMs: number[], run: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (!worthRetrying(err) || attempt >= delaysMs.length) throw err;
      console.error(`${what} failed, trying again`, (err as Error).message);
      await sleep(delaysMs[attempt]);
    }
  }
}

async function sizeOf(file: string) {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

function contentRange(header: string | null) {
  const match = header?.match(/^bytes (\d+)-\d+\/(\d+|\*)$/);
  if (!match) return null;
  return { start: Number(match[1]), total: match[2] === "*" ? null : Number(match[2]) };
}

export async function download(url: string, file: string, delaysMs = RETRY_DELAYS_MS) {
  let fresh = true;
  await withRetries("Download", delaysMs, async () => {
    const have = fresh ? 0 : await sizeOf(file);
    fresh = false;
    const response = await fetch(url, have > 0 ? { headers: { range: `bytes=${have}-` } } : {});
    if (!response.ok || !response.body) {
      throw new TransferError(
        `Original could not be downloaded: ${response.status}`,
        retryable(response.status),
      );
    }
    const range =
      response.status === 206 ? contentRange(response.headers.get("content-range")) : null;
    if (response.status === 206 && range?.start !== have) {
      await response.body.cancel();
      fresh = true;
      throw new TransferError("Storage sent another part of the original", true);
    }
    const length = Number(response.headers.get("content-length"));
    const expected = range ? range.total : response.headers.has("content-length") ? length : null;
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream),
      createWriteStream(file, { flags: range && have > 0 ? "a" : "w" }),
    );
    if (expected !== null && (await sizeOf(file)) !== expected) {
      throw new TransferError("Original was cut short", true);
    }
  });
}

export async function upload(
  url: string,
  contentType: string,
  body: Buffer,
  delaysMs = RETRY_DELAYS_MS,
) {
  await withRetries("Upload", delaysMs, async () => {
    const response = await fetch(url, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: new Uint8Array(body),
    });
    if (!response.ok) {
      throw new TransferError(
        `Result could not be uploaded: ${response.status}`,
        retryable(response.status),
      );
    }
  });
}

export async function uploadFile(
  url: string,
  contentType: string,
  file: string,
  delaysMs = RETRY_DELAYS_MS,
) {
  const { size } = await stat(file);
  await withRetries("Upload", delaysMs, async () => {
    const response = await fetch(url, {
      method: "PUT",
      headers: { "content-type": contentType, "content-length": String(size) },
      body: Readable.toWeb(createReadStream(file)) as unknown as RequestInit["body"],
      duplex: "half",
    } as RequestInit);
    if (!response.ok) {
      throw new TransferError(
        `Result could not be uploaded: ${response.status}`,
        retryable(response.status),
      );
    }
  });
  return size;
}
