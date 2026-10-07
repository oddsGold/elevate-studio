import { createHash } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createProject } from "@/server/modules/projects";
import {
  abortMultipartUpload,
  completeMultipartUpload,
  deleteObjects,
  headObject,
  presignGet,
} from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { abortUpload, completeUpload, presignUpload } from "./index";

const { PART } = vi.hoisted(() => ({ PART: 5 * 1024 * 1024 }));

vi.mock("@/shared/schemas/upload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/schemas/upload")>()),
  SINGLE_UPLOAD_MAX_BYTES: PART,
  UPLOAD_PART_BYTES: PART,
}));

const uploaded: string[] = [];
const file = new Uint8Array(PART + 1000).map((_, i) => i % 251);
file.set(mediaFile("mov"));

type Part = { partNumber: number; etag: string };

async function presign(userId: string, projectId: string) {
  const result = await presignUpload(userId, {
    filename: "Big.mov",
    mimeType: "video/quicktime",
    fileSize: file.length,
    targetType: "editor-asset",
    targetId: projectId,
  });
  uploaded.push(result.r2Key);
  if (!result.multipart) throw new Error("Expected a multipart upload");
  return result;
}

// Same as the editor: parts go one by one and ETags lose their quotes.
async function putParts(urls: { partNumber: number; presignedUrl: string }[], only?: number[]) {
  const parts: Part[] = [];
  for (const { partNumber, presignedUrl } of urls) {
    if (only && !only.includes(partNumber)) continue;
    const body = file.slice((partNumber - 1) * PART, partNumber * PART);
    const response = await fetch(presignedUrl, { method: "PUT", body });
    expect(response.status).toBe(200);
    parts.push({ partNumber, etag: response.headers.get("etag")!.replace(/"/g, "") });
  }
  return parts;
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

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("multipart uploads", { timeout: 120_000 }, () => {
  it("assembles the file from parts and counts its size", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    expect(upload.partSize).toBe(PART);
    expect(upload.partUrls.map((part) => part.partNumber)).toEqual([1, 2]);

    const parts = await putParts(upload.partUrls);
    const result = await completeUpload(user.id, { uploadId: upload.uploadId, parts });
    expect(result).toMatchObject({ filename: "Big.mov", fileSize: file.length });

    expect(await headObject(upload.r2Key)).toMatchObject({
      size: file.length,
      contentType: "video/quicktime",
    });
    const stored = new Uint8Array(
      await (await fetch(await presignGet(upload.r2Key))).arrayBuffer(),
    );
    expect(sha256(stored)).toBe(sha256(file));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      BigInt(file.length),
    );
  });

  it("asks for every part exactly once", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    const parts = await putParts(upload.partUrls);
    const invalid = { status: 400, code: "INVALID_PARTS", partCount: 2 };

    for (const bad of [
      undefined,
      [parts[0]],
      [parts[0], parts[0]],
      [parts[0], { ...parts[1], partNumber: 3 }],
    ]) {
      expect(
        await failure(completeUpload(user.id, { uploadId: upload.uploadId, parts: bad })),
      ).toEqual(invalid);
    }
    await expect(
      completeUpload(user.id, { uploadId: upload.uploadId, parts }),
    ).resolves.toBeTruthy();
  });

  it("lets the editor finish uploading parts and retry", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    const [first] = await putParts(upload.partUrls, [1]);

    expect(
      await failure(
        completeUpload(user.id, {
          uploadId: upload.uploadId,
          parts: [first, { partNumber: 2, etag: "0123456789abcdef0123456789abcdef" }],
        }),
      ),
    ).toMatchObject({ status: 422, code: "PARTS_NOT_UPLOADED" });
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "PENDING" },
    );

    const [second] = await putParts(upload.partUrls, [2]);
    await expect(
      completeUpload(user.id, { uploadId: upload.uploadId, parts: [second, first] }),
    ).resolves.toMatchObject({ fileSize: file.length });
  });

  it("finishes the upload when an earlier attempt already assembled the file", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    const parts = await putParts(upload.partUrls);
    const { r2UploadId } = await prisma.upload.findUniqueOrThrow({
      where: { id: upload.uploadId },
    });
    await completeMultipartUpload(
      upload.r2Key,
      r2UploadId!,
      parts.map((part) => ({ ...part, etag: `"${part.etag}"` })),
    );

    await expect(
      completeUpload(user.id, { uploadId: upload.uploadId, parts }),
    ).resolves.toMatchObject({ fileSize: file.length });
    expect(
      await failure(completeUpload(user.id, { uploadId: upload.uploadId, parts })),
    ).toMatchObject({ status: 409, code: "UPLOAD_NOT_PENDING" });
  });

  it("fails an upload whose parts are gone", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    const parts = await putParts(upload.partUrls);
    const { r2UploadId } = await prisma.upload.findUniqueOrThrow({
      where: { id: upload.uploadId },
    });
    await abortMultipartUpload(upload.r2Key, r2UploadId!);

    expect(await failure(completeUpload(user.id, { uploadId: upload.uploadId, parts }))).toEqual({
      status: 422,
      code: "UPLOAD_EXPIRED",
    });
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "FAILED" },
    );
  });

  it("aborts a multipart upload", async () => {
    const { user, project } = await setup();
    const upload = await presign(user.id, project.id);
    const parts = await putParts(upload.partUrls, [1]);

    await abortUpload(user.id, { uploadId: upload.uploadId });
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: upload.uploadId } })).toMatchObject(
      { status: "ABORTED" },
    );
    const response = await fetch(upload.partUrls[1].presignedUrl, {
      method: "PUT",
      body: file.slice(PART),
    });
    expect(response.status).toBe(404);
    expect(parts).toHaveLength(1);
    expect(await headObject(upload.r2Key)).toBeNull();
  });
});
