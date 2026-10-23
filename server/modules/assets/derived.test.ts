import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { ApiError } from "@/server/http/errors";
import { createProject } from "@/server/modules/projects";
import { completeUpload, presignUpload } from "@/server/modules/uploads";
import { deleteObjects, headObject } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { completeDerived, deleteProjectAsset, listProjectAssets, presignDerived } from "./index";

const SOURCE_BYTES = 2000;
const TERABYTE = 1024n * 1024n * 1024n * 1024n;
const written: string[] = [];

async function upload(userId: string, projectId: string, filename: string, type: string) {
  const bytes = mediaFile(filename.endsWith(".png") ? "png" : "mp4", SOURCE_BYTES);
  const presigned = await presignUpload(userId, {
    filename,
    mimeType: type,
    fileSize: bytes.length,
    targetType: "editor-asset",
    targetId: projectId,
  });
  written.push(presigned.r2Key);
  if (presigned.multipart) throw new Error("Expected a single upload");
  const put = await fetch(presigned.presignedUrl, {
    method: "PUT",
    body: bytes,
    headers: { "content-type": type },
  });
  expect(put.status).toBe(200);
  await completeUpload(userId, { uploadId: presigned.uploadId });
  return (await prisma.upload.findUniqueOrThrow({ where: { id: presigned.uploadId } })).assetId;
}

async function putDerived(
  userId: string,
  projectId: string,
  assetId: string,
  kind: "proxy" | "audio",
  size: number,
) {
  const mimeType = kind === "proxy" ? "video/mp4" : "audio/mp4";
  const { url, r2Key } = await presignDerived(userId, projectId, assetId, { kind, mimeType });
  written.push(r2Key);
  const put = await fetch(url, {
    method: "PUT",
    body: mediaFile(kind === "proxy" ? "mp4" : "m4a", size),
    headers: { "content-type": mimeType },
  });
  expect(put.status).toBe(200);
  return r2Key;
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, ...err.details };
    throw err;
  }
  throw new Error("Expected the call to fail");
}

const sizes = async (userId: string, projectId: string) => ({
  project: (await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).sizeBytes,
  user: (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).storageUsedBytes,
});

const used = (bytes: number) => ({ project: BigInt(bytes), user: BigInt(bytes) });

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(written);
  await prisma.$disconnect();
});

describe("presignDerived", () => {
  it("gives a link to the key the server chose", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");

    const proxy = await presignDerived(user.id, project.id, assetId, {
      kind: "proxy",
      mimeType: "video/mp4",
    });
    expect(proxy.r2Key).toBe(`u/${user.id}/p/${project.id}/assets/${assetId}/proxy.mp4`);
    expect(new URL(proxy.url).searchParams.get("X-Amz-Expires")).toBe("3600");

    const audio = await presignDerived(user.id, project.id, assetId, {
      kind: "audio",
      mimeType: "audio/mp4",
    });
    expect(audio.r2Key).toBe(`u/${user.id}/p/${project.id}/assets/${assetId}/audio.m4a`);
  });

  it("refuses other types, kinds and files that are not videos", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const logo = await upload(user.id, project.id, "Logo.png", "image/png");

    expect(
      await failure(
        presignDerived(user.id, project.id, clip, { kind: "proxy", mimeType: "video/webm" }),
      ),
    ).toMatchObject({ status: 400, code: "INVALID_DERIVED_TYPE", expected: "video/mp4" });
    expect(
      await failure(
        presignDerived(user.id, project.id, logo, { kind: "proxy", mimeType: "video/mp4" }),
      ),
    ).toMatchObject({ status: 400, code: "NOT_A_VIDEO" });
    await expect(
      presignDerived(user.id, project.id, clip, { kind: "thumb", mimeType: "image/jpeg" }),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("answers 404 for other people's, deleted and unknown files", async () => {
    const user = await createUser();
    const other = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const input = { kind: "proxy", mimeType: "video/mp4" };

    expect(await failure(presignDerived(other.id, project.id, clip, input))).toMatchObject({
      status: 404,
    });
    expect(await failure(presignDerived(user.id, project.id, "missing", input))).toMatchObject({
      status: 404,
    });
    await deleteProjectAsset(user.id, project.id, clip);
    expect(await failure(presignDerived(user.id, project.id, clip, input))).toMatchObject({
      status: 404,
    });
  });
});

describe("completeDerived", () => {
  it("records the proxy and the audio, counts them and lists links to them", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");

    const proxyKey = await putDerived(user.id, project.id, assetId, "proxy", 500);
    const afterProxy = await completeDerived(user.id, project.id, assetId, {
      kind: "proxy",
      r2Key: proxyKey,
    });
    expect(afterProxy).toMatchObject({ proxyKey, derivedSizeBytes: 500n });
    expect(await sizes(user.id, project.id)).toEqual(used(SOURCE_BYTES + 500));

    const audioKey = await putDerived(user.id, project.id, assetId, "audio", 300);
    await completeDerived(user.id, project.id, assetId, { kind: "audio", r2Key: audioKey });
    expect(await sizes(user.id, project.id)).toEqual(used(SOURCE_BYTES + 800));

    const [asset] = await listProjectAssets(user.id, project.id);
    expect(asset).toMatchObject({
      proxyR2Key: proxyKey,
      audioProxyR2Key: audioKey,
      proxyUrl: expect.any(String),
      audioProxyUrl: expect.any(String),
    });
    expect(asset).not.toHaveProperty("thumbUrl");
    const response = await fetch((asset as { proxyUrl: string }).proxyUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect((await response.arrayBuffer()).byteLength).toBe(500);
  });

  it("counts only the difference when the proxy is replaced", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");

    const key = await putDerived(user.id, project.id, assetId, "proxy", 500);
    await completeDerived(user.id, project.id, assetId, { kind: "proxy", r2Key: key });
    await putDerived(user.id, project.id, assetId, "proxy", 400);
    const asset = await completeDerived(user.id, project.id, assetId, {
      kind: "proxy",
      r2Key: key,
    });

    expect(asset.derivedSizeBytes).toBe(400n);
    expect(await sizes(user.id, project.id)).toEqual(used(SOURCE_BYTES + 400));
  });

  it("refuses keys the server did not give for this file", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const second = await upload(user.id, project.id, "Second.mp4", "video/mp4");
    const secondProxy = await putDerived(user.id, project.id, second, "proxy", 500);
    const { sourceKey } = await prisma.asset.findUniqueOrThrow({ where: { id: second } });
    const clipAudio = `u/${user.id}/p/${project.id}/assets/${clip}/audio.m4a`;

    for (const [kind, r2Key] of [
      ["proxy", secondProxy],
      ["proxy", sourceKey],
      ["proxy", clipAudio],
      ["proxy", `u/someone/p/${project.id}/assets/${clip}/proxy.mp4`],
    ]) {
      expect(
        await failure(completeDerived(user.id, project.id, clip, { kind, r2Key })),
      ).toMatchObject({ status: 400, code: "INVALID_DERIVED_KEY" });
    }
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: clip } })).toMatchObject({
      proxyKey: null,
      derivedSizeBytes: 0n,
    });
  });

  it("answers 422 when the file was not uploaded", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const { r2Key } = await presignDerived(user.id, project.id, assetId, {
      kind: "audio",
      mimeType: "audio/mp4",
    });

    expect(
      await failure(completeDerived(user.id, project.id, assetId, { kind: "audio", r2Key })),
    ).toMatchObject({ status: 422, code: "DERIVED_NOT_UPLOADED" });
  });

  it("refuses a proxy larger than the original and drops the previous one", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const key = await putDerived(user.id, project.id, assetId, "proxy", 500);
    await completeDerived(user.id, project.id, assetId, { kind: "proxy", r2Key: key });

    await putDerived(user.id, project.id, assetId, "proxy", SOURCE_BYTES + 1);
    expect(
      await failure(completeDerived(user.id, project.id, assetId, { kind: "proxy", r2Key: key })),
    ).toMatchObject({ status: 413, code: "DERIVED_TOO_LARGE", maxBytes: SOURCE_BYTES });

    expect(await headObject(key)).toBeNull();
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: assetId } })).toMatchObject({
      proxyKey: null,
      derivedSizeBytes: 0n,
    });
    expect(await sizes(user.id, project.id)).toEqual(used(SOURCE_BYTES));
  });

  it("is allowed when the storage limit is already used up", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    await prisma.user.update({
      where: { id: user.id },
      data: { storageUsedBytes: TERABYTE },
    });

    const key = await putDerived(user.id, project.id, assetId, "proxy", 500);
    await completeDerived(user.id, project.id, assetId, { kind: "proxy", r2Key: key });

    expect((await sizes(user.id, project.id)).user).toBe(TERABYTE + 500n);
  });
});

describe("derived files from the browser once Runpod makes proxies", () => {
  afterEach(() => {
    env.PROCESSING_HMAC_SECRET = undefined;
    env.RUNPOD_API_KEY = undefined;
    env.RUNPOD_ENDPOINT_ID = undefined;
  });

  it("refuses both the link and the completion", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const proxyKey = await putDerived(user.id, project.id, assetId, "proxy", 500);
    env.PROCESSING_HMAC_SECRET = "processing-secret-for-tests-0123456789";
    env.RUNPOD_API_KEY = "runpod-key";
    env.RUNPOD_ENDPOINT_ID = "endpoint-1";

    for (const kind of ["proxy", "audio"] as const) {
      const mimeType = kind === "proxy" ? "video/mp4" : "audio/mp4";
      expect(
        await failure(presignDerived(user.id, project.id, assetId, { kind, mimeType })),
      ).toMatchObject({ status: 409, code: "PROXIES_ON_SERVER" });
    }
    expect(
      await failure(
        completeDerived(user.id, project.id, assetId, { kind: "proxy", r2Key: proxyKey }),
      ),
    ).toMatchObject({ status: 409, code: "PROXIES_ON_SERVER" });
    const asset = await prisma.asset.findUniqueOrThrow({ where: { id: assetId } });
    expect(asset).toMatchObject({ proxyKey: null, derivedSizeBytes: 0n });
  });
});

describe("deleteProjectAsset with derived files", () => {
  it("deletes the proxies too and frees all the space", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const assetId = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const proxyKey = await putDerived(user.id, project.id, assetId, "proxy", 500);
    await completeDerived(user.id, project.id, assetId, { kind: "proxy", r2Key: proxyKey });
    const audioKey = await putDerived(user.id, project.id, assetId, "audio", 300);

    await deleteProjectAsset(user.id, project.id, assetId);

    expect(await headObject(proxyKey)).toBeNull();
    expect(await headObject(audioKey)).toBeNull();
    expect(await sizes(user.id, project.id)).toEqual(used(0));
    expect(
      await failure(
        completeDerived(user.id, project.id, assetId, { kind: "audio", r2Key: audioKey }),
      ),
    ).toMatchObject({ status: 404 });
  });
});
