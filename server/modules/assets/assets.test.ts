import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createProject, deleteProject } from "@/server/modules/projects";
import { completeUpload, presignUpload } from "@/server/modules/uploads";
import { deleteObjects, headObject } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { deleteProjectAsset, listProjectAssets } from "./index";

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
      microProxyR2Key: null,
      audioProxyR2Key: null,
      thumbR2Key: null,
      waveformR2Key: null,
      tags: [],
      createdAt: expect.any(String),
      sourceUrl: expect.any(String),
    });
    expect(assets[1]).toMatchObject({ kind: "image", filename: "Logo.png" });

    const url = new URL(assets[0].sourceUrl);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    const response = await fetch(assets[0].sourceUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(clip.bytes);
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
    expect(await headObject(sourceKey)).not.toBeNull();
    expect((await sizes(user.id, project.id)).user).toBe(BigInt(clip.bytes.length));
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
