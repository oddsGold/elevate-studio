import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { deleteObjects, headObject, projectDataKey } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { completeProjectData, presignProjectData, projectDataUrl } from "./data";
import { createProject } from "./index";

vi.mock("@/shared/schemas/project", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/schemas/project")>()),
  MAX_PROJECT_DATA_BYTES: 1024,
}));

const uploaded: string[] = [];

async function presign(userId: string, projectId: string, baseRevision: number) {
  const upload = await presignProjectData(userId, projectId, { baseRevision });
  uploaded.push(upload.r2Key);
  return upload;
}

async function put(url: string, data: unknown) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: typeof data === "string" ? data : JSON.stringify(data),
  });
  expect(response.status).toBe(200);
}

async function save(userId: string, projectId: string, baseRevision: number, data: unknown) {
  const { url, r2Key } = await presign(userId, projectId, baseRevision);
  await put(url, data);
  return completeProjectData(userId, projectId, { r2Key, baseRevision });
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

describe("project data", () => {
  it("saves the data and serves it back through a signed link", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const data = { schemaVersion: 12, project: { id: project.id }, clips: [1, 2, 3] };
    const size = JSON.stringify(data).length;

    const { url, r2Key, expiresIn } = await presign(user.id, project.id, 0);
    expect(r2Key).toMatch(new RegExp(`^u/${user.id}/p/${project.id}/data/1-[a-f0-9]{24}\\.json$`));
    expect(expiresIn).toBe(300);
    await put(url, data);

    const saved = await completeProjectData(user.id, project.id, {
      r2Key,
      baseRevision: 0,
      schemaVersion: 12,
      durationMs: 1500.4,
      clipCount: 3,
    });
    expect(saved).toMatchObject({
      dataKey: r2Key,
      dataRevision: 1,
      dataSizeBytes: size,
      sizeBytes: BigInt(size),
      schemaVersion: 12,
      durationMs: 1500,
      clipCount: 3,
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      BigInt(size),
    );

    const link = await projectDataUrl(saved);
    expect(link).not.toBeNull();
    expect(await (await fetch(link!)).json()).toEqual(data);
  });

  it("counts only the size change on the next save", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await save(user.id, project.id, 0, { clips: [1, 2, 3, 4, 5, 6] });
    const next = await save(user.id, project.id, 1, { clips: [] });

    const size = JSON.stringify({ clips: [] }).length;
    expect(next).toMatchObject({ dataRevision: 2, dataSizeBytes: size, sizeBytes: BigInt(size) });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      BigInt(size),
    );
  });

  it("keeps only the current data file", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const first = await save(user.id, project.id, 0, { version: 1 });
    const second = await save(user.id, project.id, 1, { version: 2 });

    expect(await headObject(first.dataKey!)).toBeNull();
    expect(await headObject(second.dataKey!)).not.toBeNull();
    expect(await (await fetch((await projectDataUrl(second))!)).json()).toEqual({ version: 2 });
  });

  it("keeps the current data file when a save is rejected", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const stale = await presign(user.id, project.id, 0);
    const saved = await save(user.id, project.id, 0, { version: 1 });
    await put(stale.url, { version: 0 });

    await failure(
      completeProjectData(user.id, project.id, { r2Key: stale.r2Key, baseRevision: 0 }),
    );
    expect(await headObject(saved.dataKey!)).not.toBeNull();
  });

  it("keeps the previous metadata when the save does not send it", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const { url, r2Key } = await presign(user.id, project.id, 0);
    await put(url, {});
    await completeProjectData(user.id, project.id, {
      r2Key,
      baseRevision: 0,
      schemaVersion: 12,
      clipCount: 4,
    });

    const next = await save(user.id, project.id, 1, {});
    expect(next).toMatchObject({ schemaVersion: 12, clipCount: 4 });
  });

  it("has no data link before the first save", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Empty");
    expect(await projectDataUrl(project)).toBeNull();
  });

  it("requires the revision the editor started from", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await expect(presignProjectData(user.id, project.id, {})).rejects.toBeInstanceOf(ZodError);
    await expect(
      completeProjectData(user.id, project.id, {
        r2Key: projectDataKey(user.id, project.id, 1, "abc"),
      } as never),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("refuses to presign from a stale revision", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await save(user.id, project.id, 0, {});

    expect(await failure(presignProjectData(user.id, project.id, { baseRevision: 0 }))).toEqual({
      status: 409,
      code: "REVISION_CONFLICT",
      currentRevision: 1,
    });
  });

  it("rejects the second tab and deletes its upload", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const first = await presign(user.id, project.id, 0);
    const second = await presign(user.id, project.id, 0);
    expect(second.r2Key).not.toBe(first.r2Key);
    await put(first.url, { tab: 1 });
    await put(second.url, { tab: 2 });

    await completeProjectData(user.id, project.id, { r2Key: first.r2Key, baseRevision: 0 });
    expect(
      await failure(
        completeProjectData(user.id, project.id, { r2Key: second.r2Key, baseRevision: 0 }),
      ),
    ).toEqual({ status: 409, code: "REVISION_CONFLICT", currentRevision: 1 });

    expect(await headObject(second.r2Key)).toBeNull();
    const current = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(current.dataKey).toBe(first.r2Key);
    expect(await (await fetch((await projectDataUrl(current))!)).json()).toEqual({ tab: 1 });
  });

  it("does not delete the current data when its key is completed again", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const saved = await save(user.id, project.id, 0, { ok: true });

    expect(
      await failure(
        completeProjectData(user.id, project.id, { r2Key: saved.dataKey!, baseRevision: 0 }),
      ),
    ).toMatchObject({ status: 409, code: "REVISION_CONFLICT" });
    expect(await headObject(saved.dataKey!)).not.toBeNull();
  });

  it("answers 422 when nothing was uploaded", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const { r2Key } = await presign(user.id, project.id, 0);

    expect(
      await failure(completeProjectData(user.id, project.id, { r2Key, baseRevision: 0 })),
    ).toEqual({ status: 422, code: "DATA_NOT_UPLOADED" });
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).dataKey).toBe(
      null,
    );
  });

  it("rejects data over the size limit and deletes it", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const { url, r2Key } = await presign(user.id, project.id, 0);
    await put(url, "x".repeat(1025));

    expect(
      await failure(completeProjectData(user.id, project.id, { r2Key, baseRevision: 0 })),
    ).toEqual({ status: 413, code: "PROJECT_DATA_TOO_LARGE", maxBytes: 1024, size: 1025 });
    expect(await headObject(r2Key)).toBeNull();
    expect(
      (await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).dataRevision,
    ).toBe(0);
  });

  it("rejects keys of another project or another revision", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const other = await createProject(user.id, "Other");

    for (const r2Key of [
      projectDataKey(user.id, other.id, 1, "abc"),
      projectDataKey(user.id, project.id, 2, "abc"),
      `u/${user.id}/p/${project.id}/assets/a1/source.mp4`,
    ]) {
      expect(
        await failure(completeProjectData(user.id, project.id, { r2Key, baseRevision: 0 })),
      ).toEqual({ status: 400, code: "INVALID_DATA_KEY" });
    }
  });

  it("answers 404 for other people's and deleted projects", async () => {
    const user = await createUser();
    const other = await createUser();
    const theirs = await createProject(other.id, "Theirs");
    const removed = await createProject(user.id, "Removed");
    await prisma.project.update({ where: { id: removed.id }, data: { deletedAt: new Date() } });

    for (const project of [theirs, removed]) {
      expect(
        await failure(presignProjectData(user.id, project.id, { baseRevision: 0 })),
      ).toMatchObject({ status: 404 });
      expect(
        await failure(
          completeProjectData(user.id, project.id, {
            r2Key: projectDataKey(user.id, project.id, 1, "abc"),
            baseRevision: 0,
          }),
        ),
      ).toMatchObject({ status: 404 });
    }
  });
});
