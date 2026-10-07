import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createProject, deleteProject } from "@/server/modules/projects";
import { deleteObjects, headObject } from "@/server/storage";
import { PLANS } from "@/shared/constants/plans";
import {
  MAX_UPLOAD_BYTES,
  SINGLE_UPLOAD_MAX_BYTES,
  UPLOAD_PART_BYTES,
} from "@/shared/schemas/upload";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { checkContent } from "./formats";
import { abortUpload, assetKindOf, completeUpload, presignUpload } from "./index";

const uploaded: string[] = [];
const bytes = mediaFile("mp4", 100);

async function presign(
  userId: string,
  projectId: string,
  file: { filename?: string; mimeType?: string; fileSize?: number } = {},
) {
  const result = await presignUpload(userId, {
    filename: file.filename ?? "Clip.MP4",
    mimeType: file.mimeType ?? "video/mp4",
    fileSize: file.fileSize ?? bytes.length,
    targetType: "editor-asset",
    targetId: projectId,
  });
  uploaded.push(result.r2Key);
  if (result.multipart) throw new Error("Expected a single upload");
  return result;
}

async function put(url: string, body: Uint8Array<ArrayBuffer> = bytes, type = "video/mp4") {
  const response = await fetch(url, { method: "PUT", body, headers: { "content-type": type } });
  expect(response.status).toBe(200);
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

async function setup() {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  return { user, project };
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("assetKindOf", () => {
  it("accepts the supported formats", () => {
    expect(assetKindOf("video/mp4", "a.MP4")).toBe("VIDEO");
    expect(assetKindOf("video/quicktime", "a.mov")).toBe("VIDEO");
    expect(assetKindOf("video/webm", "a.webm")).toBe("VIDEO");
    expect(assetKindOf("audio/mpeg", "a.mp3")).toBe("AUDIO");
    expect(assetKindOf("audio/x-wav", "a.wav")).toBe("AUDIO");
    expect(assetKindOf("image/jpeg", "a.jpeg")).toBe("IMAGE");
    expect(assetKindOf("image/png", "a.png")).toBe("IMAGE");
    expect(assetKindOf("image/webp", "a.webp")).toBe("IMAGE");
    expect(assetKindOf("image/gif", "a.gif")).toBe("IMAGE");
  });

  it("accepts an extension of another format of the same kind", () => {
    expect(assetKindOf("video/quicktime", "a.mp4")).toBe("VIDEO");
    expect(assetKindOf("image/png", "a.jpg")).toBe("IMAGE");
  });

  it("rejects everything else", () => {
    expect(assetKindOf("video/x-matroska", "a.mkv")).toBeNull();
    expect(assetKindOf("audio/mp4", "a.m4a")).toBeNull();
    expect(assetKindOf("audio/ogg", "a.ogg")).toBeNull();
    expect(assetKindOf("image/heic", "a.heic")).toBeNull();
    expect(assetKindOf("image/svg+xml", "a.svg")).toBeNull();
    expect(assetKindOf("font/ttf", "a.ttf")).toBeNull();
    expect(assetKindOf("application/octet-stream", "a.cube")).toBeNull();
    expect(assetKindOf("video/mp4", "a.mp3")).toBeNull();
    expect(assetKindOf("video/mp4", "clip")).toBeNull();
  });
});

describe("checkContent", () => {
  it("recognises every supported format", async () => {
    const cases = [
      ["VIDEO", "mp4", "video/mp4"],
      ["VIDEO", "mov", "video/quicktime"],
      ["VIDEO", "webm", "video/webm"],
      ["AUDIO", "mp3", "audio/mpeg"],
      ["AUDIO", "wav", "audio/wav"],
      ["IMAGE", "jpg", "image/jpeg"],
      ["IMAGE", "png", "image/png"],
      ["IMAGE", "webp", "image/webp"],
      ["IMAGE", "gif", "image/gif"],
    ] as const;
    for (const [kind, format, detectedType] of cases) {
      expect(await checkContent(kind, mediaFile(format))).toEqual({ ok: true, detectedType });
    }
  });

  it("rejects content of another kind or an unknown format", async () => {
    expect(await checkContent("VIDEO", mediaFile("mp3"))).toEqual({
      ok: false,
      detectedType: "audio/mpeg",
    });
    expect(await checkContent("AUDIO", mediaFile("m4a"))).toEqual({
      ok: false,
      detectedType: "audio/x-m4a",
    });
    expect(await checkContent("IMAGE", mediaFile("pdf"))).toEqual({
      ok: false,
      detectedType: "application/pdf",
    });
    expect(await checkContent("VIDEO", new Uint8Array(100))).toEqual({
      ok: false,
      detectedType: null,
    });
  });
});

describe("uploads", () => {
  it("uploads a file into the project and counts its size", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);

    expect(upload).toEqual({
      uploadId: expect.any(String),
      multipart: false,
      presignedUrl: expect.any(String),
      r2Key: expect.stringMatching(
        new RegExp(`^u/${user.id}/p/${project.id}/assets/[^/]+/source\\.mp4$`),
      ),
      expiresAt: expect.any(String),
    });
    const pending = await prisma.asset.findFirstOrThrow({ where: { projectId: project.id } });
    expect(pending).toMatchObject({
      status: "UPLOADING",
      kind: "VIDEO",
      originalName: "Clip.MP4",
      sourceKey: upload.r2Key,
      ownerId: user.id,
      uploadedById: user.id,
    });

    await put(upload.presignedUrl);
    const file = await completeUpload(user.id, { uploadId: upload.uploadId });
    expect(file).toEqual({
      fileId: pending.id,
      filename: "Clip.MP4",
      fileSize: bytes.length,
      mimeType: "video/mp4",
    });

    expect(await prisma.asset.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: "READY",
      sizeBytes: BigInt(bytes.length),
    });
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "COMPLETED" },
    );
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).sizeBytes).toBe(
      BigInt(bytes.length),
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      BigInt(bytes.length),
    );
  });

  it("accepts each upload only once", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    await put(upload.presignedUrl);
    await completeUpload(user.id, { uploadId: upload.uploadId });

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toEqual({
      status: 409,
      code: "UPLOAD_NOT_PENDING",
      uploadStatus: "COMPLETED",
    });
  });

  it("lets the editor retry complete when the file is not there yet", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toEqual({
      status: 422,
      code: "FILE_NOT_UPLOADED",
    });
    await put(upload.presignedUrl);
    await expect(completeUpload(user.id, { uploadId: upload.uploadId })).resolves.toMatchObject({
      fileSize: bytes.length,
    });
  });

  it("rejects a file of another size and deletes it", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id, { fileSize: bytes.length + 10 });
    await put(upload.presignedUrl);

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toEqual({
      status: 422,
      code: "SIZE_MISMATCH",
      expected: bytes.length + 10,
      actual: bytes.length,
    });
    expect(await headObject(upload.r2Key)).toBeNull();
    expect(await prisma.asset.findFirstOrThrow()).toMatchObject({
      status: "FAILED",
      deletedAt: expect.any(Date),
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      0n,
    );
  });

  it("aborts an upload and deletes what was uploaded", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    await put(upload.presignedUrl);

    await abortUpload(user.id, { uploadId: upload.uploadId });
    expect(await headObject(upload.r2Key)).toBeNull();
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "ABORTED" },
    );
    expect(await prisma.asset.findFirstOrThrow()).toMatchObject({ status: "FAILED" });
    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toEqual({
      status: 409,
      code: "UPLOAD_NOT_PENDING",
      uploadStatus: "ABORTED",
    });
  });

  it("validates the file before giving out a link", async () => {
    const { user, project } = await setup();

    expect(await failure(presign(user.id, project.id, { fileSize: MAX_UPLOAD_BYTES + 1 }))).toEqual(
      { status: 413, code: "FILE_TOO_LARGE", maxSize: MAX_UPLOAD_BYTES },
    );
    expect(
      await failure(
        presign(user.id, project.id, { filename: "a.pdf", mimeType: "application/pdf" }),
      ),
    ).toEqual({ status: 400, code: "UNSUPPORTED_FILE_TYPE", supported: expect.any(Array) });
    await expect(
      presignUpload(user.id, { filename: "a.mp4", mimeType: "video/mp4", targetId: project.id }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await prisma.asset.count()).toBe(0);
  });

  it("gives out 24-hour part links for files over 100 MB", async () => {
    const { user, project } = await setup();
    const fileSize = SINGLE_UPLOAD_MAX_BYTES + 5 * UPLOAD_PART_BYTES + 1;
    const result = await presignUpload(user.id, {
      filename: "Long take.mov",
      mimeType: "video/quicktime",
      fileSize,
      targetType: "editor-asset",
      targetId: project.id,
    });

    expect(result).toEqual({
      uploadId: expect.any(String),
      multipart: true,
      partUrls: expect.any(Array),
      partSize: UPLOAD_PART_BYTES,
      r2Key: expect.stringMatching(/\/source\.mov$/),
      expiresAt: expect.any(String),
    });
    if (!result.multipart) throw new Error("Expected a multipart upload");
    expect(result.partUrls).toHaveLength(16);
    result.partUrls.forEach((part, i) => {
      expect(part.partNumber).toBe(i + 1);
      const url = new URL(part.presignedUrl);
      expect(url.searchParams.get("partNumber")).toBe(String(i + 1));
      expect(url.searchParams.get("X-Amz-Expires")).toBe("86400");
    });
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(23 * 3600 * 1000);
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: result.uploadId } })).toMatchObject(
      { partCount: 16, r2UploadId: expect.any(String) },
    );

    await abortUpload(user.id, { uploadId: result.uploadId });
  });

  it("rejects a file whose content is not what it claims and deletes it", async () => {
    const { user, project } = await setup();
    const pdf = mediaFile("pdf", 100);
    const upload = await presign(user.id, project.id, { fileSize: pdf.length });
    await put(upload.presignedUrl, pdf);

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toEqual({
      status: 422,
      code: "CONTENT_MISMATCH",
      detectedType: "application/pdf",
    });
    expect(await headObject(upload.r2Key)).toBeNull();
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "FAILED" },
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      0n,
    );
  });

  it("accepts a MOV file named .mp4", async () => {
    const { user, project } = await setup();
    const mov = mediaFile("mov", 100);
    const upload = await presign(user.id, project.id, { fileSize: mov.length });
    await put(upload.presignedUrl, mov);
    await expect(completeUpload(user.id, { uploadId: upload.uploadId })).resolves.toMatchObject({
      fileSize: mov.length,
    });
  });

  it("checks the storage quota before and after the upload", async () => {
    const quota = BigInt(PLANS.MAX.storageBytes);
    const full = await createUser({ storageUsedBytes: quota });
    const fullProject = await createProject(full.id, "Full");
    expect(await failure(presign(full.id, fullProject.id))).toMatchObject({
      status: 413,
      code: "STORAGE_QUOTA_EXCEEDED",
    });

    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    await put(upload.presignedUrl);
    await prisma.user.update({ where: { id: user.id }, data: { storageUsedBytes: quota } });

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toMatchObject({
      status: 413,
      code: "STORAGE_QUOTA_EXCEEDED",
    });
    expect(await headObject(upload.r2Key)).toBeNull();
  });

  it("answers 404 for other people's projects and uploads", async () => {
    const { user, project } = await setup();
    const other = await createUser();
    const removed = await createProject(user.id, "Removed");
    await deleteProject(user.id, removed.id);

    expect(await failure(presign(other.id, project.id))).toMatchObject({ status: 404 });
    expect(await failure(presign(user.id, removed.id))).toMatchObject({ status: 404 });

    const upload = await presign(user.id, project.id);
    expect(await failure(completeUpload(other.id, { uploadId: upload.uploadId }))).toMatchObject({
      status: 404,
    });
    expect(await failure(abortUpload(other.id, { uploadId: upload.uploadId }))).toMatchObject({
      status: 404,
    });
  });

  it("fails the upload when its project was deleted meanwhile", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    await put(upload.presignedUrl);
    await deleteProject(user.id, project.id);

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId }))).toMatchObject({
      status: 404,
    });
    expect(await headObject(upload.r2Key)).toBeNull();
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "FAILED" },
    );
  });
});
