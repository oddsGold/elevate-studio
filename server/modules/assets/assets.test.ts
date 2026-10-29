import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createProject, deleteProject } from "@/server/modules/projects";
import { completeUpload, presignUpload } from "@/server/modules/uploads";
import { deleteObjects, headObject } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { assetLinkSignedAt, deleteProjectAsset, listProjectAssets, setAssetTags } from "./index";

const uploaded: string[] = [];

async function upload(userId: string, projectId: string, filename: string, type: string) {
  const bytes = mediaFile(filename.endsWith(".png") ? "png" : "mp4", 200);
  const presigned = await presignUpload(userId, {
    filename,
    mimeType: type,
    fileSize: bytes.length,
    targetType: "editor-asset",
    targetId: projectId,
  });
  uploaded.push(presigned.r2Key);
  if (presigned.multipart) throw new Error("Expected a single upload");
  const put = await fetch(presigned.presignedUrl, {
    method: "PUT",
    body: bytes,
    headers: { "content-type": type },
  });
  expect(put.status).toBe(200);
  await completeUpload(userId, { uploadId: presigned.uploadId });
  return {
    bytes,
    assetId: (await prisma.upload.findUniqueOrThrow({ where: { id: presigned.uploadId } })).assetId,
  };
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

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("listProjectAssets", () => {
  it("lists uploaded files in the Elevate 2.0 format with a link to read them", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const logo = await upload(user.id, project.id, "Logo.png", "image/png");

    const assets = await listProjectAssets(user.id, project.id);
    expect(assets.map((a) => a.id)).toEqual([clip.assetId, logo.assetId]);
    expect(assets[0]).toEqual({
      id: clip.assetId,
      projectId: project.id,
      ownerId: user.id,
      filename: "Clip.mp4",
      mimeType: "video/mp4",
      fileSize: clip.bytes.length,
      r2Key: expect.stringMatching(new RegExp(`/assets/${clip.assetId}/source\\.mp4$`)),
      kind: "video",
      durationMs: null,
      width: null,
      height: null,
      sourceFps: null,
      proxyR2Key: null,
      proxyHighR2Key: null,
      proxyMediumR2Key: null,
      proxyLowR2Key: null,
      microProxyR2Key: null,
      audioProxyR2Key: null,
      thumbR2Key: null,
      waveformR2Key: null,
      tags: [],
      createdAt: expect.any(String),
      processing: "pending",
      sourceUrl: expect.any(String),
      proxyRanges: [],
    });
    expect(assets[1]).toMatchObject({ kind: "image", filename: "Logo.png", processing: "done" });

    const url = new URL(assets[0].sourceUrl);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("5400");
    const response = await fetch(assets[0].sourceUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(clip.bytes);
  });

  it("links every proxy level and plays the best one by default", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    await prisma.asset.update({
      where: { id: clip.assetId },
      data: { proxyMediumKey: "proxy-medium.mp4", proxyLowKey: "proxy-low.mp4" },
    });

    const [asset] = await listProjectAssets(user.id, project.id);

    expect(asset).toMatchObject({
      proxyR2Key: "proxy-medium.mp4",
      proxyMediumR2Key: "proxy-medium.mp4",
      proxyLowR2Key: "proxy-low.mp4",
      proxyUrl: expect.stringContaining("proxy-medium.mp4"),
      proxyMediumUrl: expect.stringContaining("proxy-medium.mp4"),
      proxyLowUrl: expect.stringContaining("proxy-low.mp4"),
    });
    expect(asset).not.toHaveProperty("proxyHighUrl");
  });

  it("lists the proxy ranges of a file with links to the ready ones", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const range = async (startMs: number, status: "RUNNING" | "SUCCEEDED" | "FAILED") => {
      const ready = status === "SUCCEEDED";
      const row = await prisma.assetProxyRange.create({
        data: {
          assetId: clip.assetId,
          startMs,
          endMs: startMs + 60_000,
          highKey: ready ? `range-${startMs}-high.mp4` : null,
          lowKey: ready ? `range-${startMs}-low.mp4` : null,
        },
      });
      await prisma.processingJob.create({
        data: {
          assetId: clip.assetId,
          projectId: project.id,
          userId: user.id,
          type: "PROXY_RANGE",
          status,
          proxyRangeId: row.id,
        },
      });
      return row;
    };
    const failed = await range(300_000, "FAILED");
    const ready = await range(0, "SUCCEEDED");
    const running = await range(100_000, "RUNNING");

    const [asset] = await listProjectAssets(user.id, project.id);

    expect(asset.proxyRanges).toEqual([
      {
        id: ready.id,
        startMs: 0,
        endMs: 60_000,
        status: "ready",
        highUrl: expect.stringContaining("range-0-high.mp4"),
        lowUrl: expect.stringContaining("range-0-low.mp4"),
      },
      { id: running.id, startMs: 100_000, endMs: 160_000, status: "pending" },
      { id: failed.id, startMs: 300_000, endMs: 360_000, status: "failed" },
    ]);
    expect(new URL(asset.proxyRanges[0].highUrl!).searchParams.get("X-Amz-Expires")).toBe("5400");
  });

  it("leaves out files that are not ready or were deleted", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const ready = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const base = {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind: "VIDEO" as const,
      originalName: "x.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1n,
      sourceKey: "unused",
    };
    await prisma.asset.createMany({
      data: [
        { ...base, status: "UPLOADING" },
        { ...base, status: "FAILED" },
        { ...base, status: "READY", deletedAt: new Date() },
      ],
    });

    const assets = await listProjectAssets(user.id, project.id);
    expect(assets.map((a) => a.id)).toEqual([ready.assetId]);
  });

  it("keeps the same links for half an hour and signs new ones after that", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const linkAt = async (time: string) => {
      vi.setSystemTime(new Date(time));
      const [asset] = await listProjectAssets(user.id, project.id);
      return asset.sourceUrl;
    };

    vi.useFakeTimers({ toFake: ["Date"] });
    const first = await linkAt("2026-10-11T10:00:00Z");
    expect(await linkAt("2026-10-11T10:29:59Z")).toBe(first);
    expect(new URL(first).searchParams.get("X-Amz-Date")).toBe("20261011T100000Z");

    const next = await linkAt("2026-10-11T10:30:00Z");
    expect(next).not.toBe(first);
    expect(new URL(next).searchParams.get("X-Amz-Date")).toBe("20261011T103000Z");
  });

  it("answers 404 for other people's and deleted projects", async () => {
    const user = await createUser();
    const other = await createUser();
    const project = await createProject(user.id, "Promo");
    const removed = await createProject(user.id, "Removed");
    await deleteProject(user.id, removed.id);

    expect(await failure(listProjectAssets(other.id, project.id))).toMatchObject({ status: 404 });
    expect(await failure(listProjectAssets(user.id, removed.id))).toMatchObject({ status: 404 });
    expect(await listProjectAssets(user.id, project.id)).toEqual([]);
  });
});

describe("assetLinkSignedAt", () => {
  it("rounds the time down to the start of the half-hour window", () => {
    expect(assetLinkSignedAt(Date.parse("2026-10-11T10:29:59.999Z")).toISOString()).toBe(
      "2026-10-11T10:00:00.000Z",
    );
    expect(assetLinkSignedAt(Date.parse("2026-10-11T10:30:00Z")).toISOString()).toBe(
      "2026-10-11T10:30:00.000Z",
    );
  });
});

describe("deleteProjectAsset", () => {
  const sizes = async (userId: string, projectId: string) => ({
    project: (await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).sizeBytes,
    user: (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).storageUsedBytes,
  });

  it("deletes the file and frees its space", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const logo = await upload(user.id, project.id, "Logo.png", "image/png");
    const { sourceKey } = await prisma.asset.findUniqueOrThrow({ where: { id: clip.assetId } });
    const total = BigInt(clip.bytes.length + logo.bytes.length);
    expect(await sizes(user.id, project.id)).toEqual({ project: total, user: total });

    await deleteProjectAsset(user.id, project.id, clip.assetId);

    expect(await headObject(sourceKey)).toBeNull();
    expect((await listProjectAssets(user.id, project.id)).map((a) => a.id)).toEqual([logo.assetId]);
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: clip.assetId } })).toMatchObject({
      deletedAt: expect.any(Date),
    });
    const left = BigInt(logo.bytes.length);
    expect(await sizes(user.id, project.id)).toEqual({ project: left, user: left });

    expect(await failure(deleteProjectAsset(user.id, project.id, clip.assetId))).toMatchObject({
      status: 404,
    });
    expect(await sizes(user.id, project.id)).toEqual({ project: left, user: left });
  });

  it("answers 404 for other people's files and files of another project", async () => {
    const user = await createUser();
    const other = await createUser();
    const project = await createProject(user.id, "Promo");
    const second = await createProject(user.id, "Second");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");

    for (const [who, where] of [
      [other.id, project.id],
      [user.id, second.id],
      [user.id, "missing"],
    ]) {
      expect(await failure(deleteProjectAsset(who, where, clip.assetId))).toMatchObject({
        status: 404,
      });
    }
    expect(await failure(deleteProjectAsset(user.id, project.id, "missing"))).toMatchObject({
      status: 404,
    });

    await deleteProject(user.id, project.id);
    expect(await failure(deleteProjectAsset(user.id, project.id, clip.assetId))).toMatchObject({
      status: 404,
    });

    const { sourceKey } = await prisma.asset.findUniqueOrThrow({ where: { id: clip.assetId } });
    expect(await headObject(sourceKey)).toBeNull();
    expect((await sizes(user.id, project.id)).user).toBe(0n);
  });

  it("does not delete a file that is still uploading", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const presigned = await presignUpload(user.id, {
      filename: "Clip.mp4",
      mimeType: "video/mp4",
      fileSize: 100,
      targetType: "editor-asset",
      targetId: project.id,
    });
    const { assetId } = await prisma.upload.findUniqueOrThrow({
      where: { id: presigned.uploadId },
    });

    expect(await failure(deleteProjectAsset(user.id, project.id, assetId))).toMatchObject({
      status: 404,
    });
  });
});

describe("setAssetTags", () => {
  it("replaces the tags and shows them in the list", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");

    expect(
      await setAssetTags(user.id, project.id, clip.assetId, {
        tags: [" scene:intro ", "Scene:Intro", "b-roll", ""],
      }),
    ).toEqual({ id: clip.assetId, tags: ["scene:intro", "b-roll"] });
    expect((await listProjectAssets(user.id, project.id))[0].tags).toEqual([
      "scene:intro",
      "b-roll",
    ]);

    await setAssetTags(user.id, project.id, clip.assetId, { tags: [] });
    expect((await listProjectAssets(user.id, project.id))[0].tags).toEqual([]);
  });

  it("keeps the tags when the body has no list", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    await setAssetTags(user.id, project.id, clip.assetId, { tags: ["keep"] });

    for (const body of [{}, { tags: "keep" }, null]) {
      await expect(setAssetTags(user.id, project.id, clip.assetId, body)).rejects.toBeInstanceOf(
        ZodError,
      );
    }
    expect((await listProjectAssets(user.id, project.id))[0].tags).toEqual(["keep"]);
  });

  it("answers 404 for other people's, deleted and unfinished files", async () => {
    const user = await createUser();
    const other = await createUser();
    const project = await createProject(user.id, "Promo");
    const clip = await upload(user.id, project.id, "Clip.mp4", "video/mp4");
    const removed = await upload(user.id, project.id, "Old.mp4", "video/mp4");
    await deleteProjectAsset(user.id, project.id, removed.assetId);
    const pending = await presignUpload(user.id, {
      filename: "New.mp4",
      mimeType: "video/mp4",
      fileSize: 100,
      targetType: "editor-asset",
      targetId: project.id,
    });
    const { assetId: pendingId } = await prisma.upload.findUniqueOrThrow({
      where: { id: pending.uploadId },
    });
    const body = { tags: ["x"] };

    for (const [who, assetId] of [
      [other.id, clip.assetId],
      [user.id, removed.assetId],
      [user.id, pendingId],
      [user.id, "missing"],
    ]) {
      expect(await failure(setAssetTags(who, project.id, assetId, body))).toMatchObject({
        status: 404,
      });
    }
    expect((await listProjectAssets(user.id, project.id))[0].tags).toEqual([]);
  });
});
