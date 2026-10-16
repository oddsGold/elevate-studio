import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";

export async function download(url: string, file: string) {
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Original could not be downloaded: ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(file));
}

export async function upload(url: string, contentType: string, body: Buffer) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "content-type": contentType },
    body: new Uint8Array(body),
  });
  if (!response.ok) throw new Error(`Result could not be uploaded: ${response.status}`);
}
