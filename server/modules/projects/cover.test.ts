import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { deleteObjects, headObject } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile, type MediaFormat } from "@/test/media";
import { completeProjectCover, presignProjectCover } from "./cover";
import { completeProjectData, presignProjectData } from "./data";
import { createProject, deleteProject } from "./index";

vi.mock("@/shared/schemas/project", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/schemas/project")>()),
  MAX_PROJECT_COVER_BYTES: 1024,
}));

const uploaded: string[] = [];

async function presign(userId: string, projectId: string, mimeType = "image/jpeg") {
  const upload = await presignProjectCover(userId, projectId, { mimeType });
  uploaded.push(upload.r2Key);
  return upload;
}

async function put(url: string, mimeType: string, body: Uint8Array) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "content-type": mimeType },
    body: Buffer.from(body),
  });
  expect(response.status).toBe(200);
}

async function upload(
  userId: string,
  projectId: string,
  format: MediaFormat = "jpg",
  mimeType = "image/jpeg",
  length?: number,
) {
  const { url, r2Key } = await presign(userId, projectId, mimeType);
  await put(url, mimeType, mediaFile(format, length));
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

async function storageOf(userId: string, projectId: string) {
  const [user, project] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.project.findUniqueOrThrow({ where: { id: projectId } }),
  ]);
  return {
    user: user.storageUsedBytes,
    project: project.sizeBytes,
    cover: project.thumbSizeBytes,
  };
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("project cover", () => {
  it("keeps the uploaded cover and counts it in storage", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");

    const { r2Key, expiresIn } = await presign(user.id, project.id, "image/webp");
    expect(r2Key).toMatch(new RegExp(`^u/${user.id}/p/${project.id}/cover/[a-f0-9]{24}\\.webp$`));
    expect(expiresIn).toBe(300);

    const key = await upload(user.id, project.id, "webp", "image/webp", 200);
    const saved = await completeProjectCover(user.id, project.id, { r2Key: key });
    expect(saved.thumbKey).toBe(key);
    expect(saved.updatedAt).toEqual(project.updatedAt);
    expect(await storageOf(user.id, project.id)).toEqual({ user: 200n, project: 200n, cover: 200 });
  });

  it("replaces the old cover, deletes its file and frees its space", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const first = await upload(user.id, project.id, "jpg", "image/jpeg", 300);
    await completeProjectCover(user.id, project.id, { r2Key: first });

    const second = await upload(user.id, project.id, "png", "image/png", 100);
    const saved = await completeProjectCover(user.id, project.id, { r2Key: second });

    expect(saved.thumbKey).toBe(second);
    expect(await headObject(first)).toBeNull();
    expect(await storageOf(user.id, project.id)).toEqual({ user: 100n, project: 100n, cover: 100 });
  });

  it("does nothing when the same cover is completed twice", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const key = await upload(user.id, project.id, "jpg", "image/jpeg", 100);

    await completeProjectCover(user.id, project.id, { r2Key: key });
    const again = await completeProjectCover(user.id, project.id, { r2Key: key });

    expect(again.thumbKey).toBe(key);
    expect(await headObject(key)).not.toBeNull();
    expect(await storageOf(user.id, project.id)).toEqual({ user: 100n, project: 100n, cover: 100 });
  });

  it("keeps the project data and the cover apart in storage", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const data = await presignProjectData(user.id, project.id, { baseRevision: 0 });
    uploaded.push(data.r2Key);
    const response = await fetch(data.url, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "[1,2,3]",
    });
    expect(response.status).toBe(200);
    await completeProjectData(user.id, project.id, { r2Key: data.r2Key, baseRevision: 0 });

    const key = await upload(user.id, project.id, "jpg", "image/jpeg", 100);
    await completeProjectCover(user.id, project.id, { r2Key: key });

    expect(await storageOf(user.id, project.id)).toEqual({ user: 107n, project: 107n, cover: 100 });
  });

  it("accepts only JPEG, WebP and PNG", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    for (const mimeType of ["image/gif", "image/svg+xml", "text/html", undefined]) {
      await expect(presignProjectCover(user.id, project.id, { mimeType })).rejects.toBeInstanceOf(
        ZodError,
      );
    }
  });

  it("rejects a cover larger than the limit and deletes the file", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const key = await upload(user.id, project.id, "jpg", "image/jpeg", 2000);

    expect(await failure(completeProjectCover(user.id, project.id, { r2Key: key }))).toMatchObject({
      status: 413,
      code: "COVER_TOO_LARGE",
      maxBytes: 1024,
      size: 2000,
    });
    expect(await headObject(key)).toBeNull();
    expect((await storageOf(user.id, project.id)).cover).toBe(0);
  });

  it("rejects a file that is not the image its name says", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const png = await upload(user.id, project.id, "png", "image/jpeg");
    const pdf = await upload(user.id, project.id, "pdf", "image/png");

    for (const key of [png, pdf]) {
      expect(
        await failure(completeProjectCover(user.id, project.id, { r2Key: key })),
      ).toMatchObject({ status: 422, code: "CONTENT_MISMATCH" });
      expect(await headObject(key)).toBeNull();
    }
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).thumbKey).toBe(
      null,
    );
  });

  it("rejects keys of another project and files that were never uploaded", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const other = await createProject(user.id, "Other");
    const foreign = await upload(user.id, other.id);
    const { r2Key: missing } = await presign(user.id, project.id);

    for (const r2Key of [foreign, `u/${user.id}/p/${project.id}/data/1-abc.json`, "x"]) {
      expect(await failure(completeProjectCover(user.id, project.id, { r2Key }))).toMatchObject({
        status: 400,
        code: "INVALID_COVER_KEY",
      });
    }
    expect(
      await failure(completeProjectCover(user.id, project.id, { r2Key: missing })),
    ).toMatchObject({ status: 422, code: "COVER_NOT_UPLOADED" });
  });

  it("keeps the newest cover when two tabs finish together", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const [a, b] = await Promise.all([
      upload(user.id, project.id, "jpg", "image/jpeg", 100),
      upload(user.id, project.id, "jpg", "image/jpeg", 200),
    ]);

    await Promise.all([
      completeProjectCover(user.id, project.id, { r2Key: a }),
      completeProjectCover(user.id, project.id, { r2Key: b }),
    ]);

    const saved = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    const loser = saved.thumbKey === a ? b : a;
    expect([a, b]).toContain(saved.thumbKey);
    expect(await headObject(loser)).toBeNull();
    expect(await storageOf(user.id, project.id)).toEqual({
      user: BigInt(saved.thumbSizeBytes),
      project: BigInt(saved.thumbSizeBytes),
      cover: saved.thumbSizeBytes,
    });
  });

  it("hides other people's and deleted projects behind 404", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const theirs = await createProject(other.id, "Theirs");
    const mine = await createProject(me.id, "Mine");
    const key = await upload(me.id, mine.id);
    await deleteProject(me.id, mine.id);

    expect(
      await failure(presignProjectCover(me.id, theirs.id, { mimeType: "image/jpeg" })),
    ).toEqual({ status: 404 });
    expect(await failure(completeProjectCover(me.id, mine.id, { r2Key: key }))).toEqual({
      status: 404,
    });
  });
});
