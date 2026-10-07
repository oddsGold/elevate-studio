import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  abortMultipartUpload,
  assetDerivedKey,
  assetSourceKey,
  completeMultipartUpload,
  contentDisposition,
  createMultipartUpload,
  deleteObjects,
  deletePrefix,
  DERIVED_MEDIA_CACHE_CONTROL,
  headObject,
  presignGet,
  presignPut,
  presignUploadPart,
  projectPrefix,
  userPrefix,
} from "./index";

const userId = `test-${randomUUID()}`;
const created: string[] = [];

function key(name: string) {
  const k = assetSourceKey(userId, "p1", randomUUID(), name);
  created.push(k);
  return k;
}

async function put(
  url: string,
  body: Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) {
  const response = await fetch(url, { method: "PUT", body, headers });
  expect(response.status).toBe(200);
  return response;
}

afterAll(async () => {
  await deleteObjects(created);
});

describe("contentDisposition", () => {
  it("keeps an ASCII fallback and the UTF-8 name", () => {
    expect(contentDisposition('My "clip".mp4')).toBe(
      `attachment; filename="My _clip_.mp4"; filename*=UTF-8''My%20%22clip%22.mp4`,
    );
    expect(contentDisposition("відео.mp4", "inline")).toBe(
      `inline; filename="_____.mp4"; filename*=UTF-8''${encodeURIComponent("відео.mp4")}`,
    );
  });
});

describe("storage", () => {
  it("uploads through a signed PUT link and reads it back through a signed GET link", async () => {
    const k = key("clip.mp4");
    const body = new TextEncoder().encode("hello storage");

    await put(await presignPut(k, { contentType: "video/mp4" }), body, {
      "Content-Type": "video/mp4",
    });

    expect(await headObject(k)).toMatchObject({ size: body.length, contentType: "video/mp4" });

    const response = await fetch(await presignGet(k, { downloadName: "Мій кліп.mp4" }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("hello storage");
    expect(response.headers.get("content-disposition")).toBe(contentDisposition("Мій кліп.mp4"));
  });

  it("returns the cache header for derived media links", async () => {
    const k = assetDerivedKey(userId, "p1", randomUUID(), "proxy.mp4");
    created.push(k);
    await put(await presignPut(k, { contentType: "video/mp4" }), new Uint8Array([1, 2, 3]), {
      "Content-Type": "video/mp4",
    });

    const response = await fetch(
      await presignGet(k, { cacheControl: DERIVED_MEDIA_CACHE_CONTROL }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(DERIVED_MEDIA_CACHE_CONTROL);
  });

  it("rejects a signed PUT with a different content type", async () => {
    const k = key("clip.mp4");
    const response = await fetch(await presignPut(k, { contentType: "video/mp4" }), {
      method: "PUT",
      body: new Uint8Array([1]),
      headers: { "Content-Type": "text/html" },
    });
    expect(response.status).toBe(403);
    expect(await headObject(k)).toBeNull();
  });

  it("assembles a multipart upload from signed part links", { timeout: 60_000 }, async () => {
    const k = key("big.mov");
    const partSize = 5 * 1024 * 1024;
    const parts = [new Uint8Array(partSize).fill(1), new Uint8Array(partSize).fill(2)];

    const uploadId = await createMultipartUpload(k, "video/quicktime");
    const uploaded = await Promise.all(
      parts.map(async (body, i) => {
        const response = await put(await presignUploadPart(k, uploadId, i + 1), body);
        const etag = response.headers.get("etag");
        expect(etag).toBeTruthy();
        return { partNumber: i + 1, etag: etag! };
      }),
    );
    await completeMultipartUpload(k, uploadId, uploaded.reverse());

    expect(await headObject(k)).toMatchObject({
      size: partSize * 2,
      contentType: "video/quicktime",
    });

    const response = await fetch(await presignGet(k), {
      headers: { Range: `bytes=${partSize - 1}-${partSize}` },
    });
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2]);
  });

  it("aborts a multipart upload without creating the object", async () => {
    const k = key("aborted.mov");
    const uploadId = await createMultipartUpload(k, "video/quicktime");
    await put(await presignUploadPart(k, uploadId, 1), new Uint8Array(1024));
    await abortMultipartUpload(k, uploadId);

    await expect(completeMultipartUpload(k, uploadId, [])).rejects.toThrow();
    expect(await headObject(k)).toBeNull();
  });

  it("deletes objects and ignores keys that don't exist", async () => {
    const keys = [key("a.mp4"), key("b.mp4")];
    for (const k of keys) {
      await put(await presignPut(k, { contentType: "video/mp4" }), new Uint8Array([1]), {
        "Content-Type": "video/mp4",
      });
    }

    await deleteObjects([...keys, `${userPrefix(userId)}missing`]);

    expect(await headObject(keys[0])).toBeNull();
    expect(await headObject(keys[1])).toBeNull();
  });

  it("deletes everything under a prefix and nothing next to it", async () => {
    const projectId = randomUUID();
    const inside = [
      assetSourceKey(userId, projectId, "a1", "clip.mp4"),
      assetDerivedKey(userId, projectId, "a1", "proxy.mp4"),
      `${projectPrefix(userId, projectId)}data/1-abc.json`,
    ];
    const nextTo = assetSourceKey(userId, `${projectId}x`, "a1", "clip.mp4");
    created.push(...inside, nextTo);
    for (const k of [...inside, nextTo]) {
      await put(await presignPut(k, { contentType: "text/plain" }), new Uint8Array([1]), {
        "content-type": "text/plain",
      });
    }

    expect(await deletePrefix(projectPrefix(userId, projectId))).toBe(3);

    for (const k of inside) expect(await headObject(k)).toBeNull();
    expect(await headObject(nextTo)).not.toBeNull();
    expect(await deletePrefix(projectPrefix(userId, projectId))).toBe(0);
    await expect(deletePrefix("u/x")).rejects.toThrow("Invalid storage prefix");
  });
});
