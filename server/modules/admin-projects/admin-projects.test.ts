import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { AssetStatus } from "@/server/generated/prisma/client";
import { createProject } from "@/server/modules/projects";
import { deleteObjects, presignPut } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import {
  adminDownloadLink,
  DEFAULT_PROJECT_PAGE_SIZE,
  deleteAdminAsset,
  deleteAdminProject,
  getAdminProject,
  listAdminProjects,
  parseProjectQuery,
  projectQueryParams,
} from ".";

const storage = vi.hoisted(() => ({ configured: true }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "R2_BUCKET" && !storage.configured ? undefined : Reflect.get(target, key),
    }),
  };
});

const uploaded: string[] = [];

async function upload(key: string) {
  const response = await fetch(await presignPut(key, { contentType: "video/mp4" }), {
    method: "PUT",
    body: new Uint8Array([1, 2, 3]),
    headers: { "Content-Type": "video/mp4" },
  });
  expect(response.status).toBe(200);
  uploaded.push(key);
}

async function addFile(
  project: { id: string; ownerId: string },
  {
    name = "Clip.mp4",
    size = 1000n,
    derived = 0n,
    status = "READY",
    deleted = false,
    createdAt,
  }: {
    name?: string;
    size?: bigint;
    derived?: bigint;
    status?: AssetStatus;
    deleted?: boolean;
    createdAt?: Date;
  } = {},
) {
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: project.ownerId,
      uploadedById: project.ownerId,
      kind: "VIDEO",
      originalName: name,
      mimeType: "video/mp4",
      sizeBytes: size,
      derivedSizeBytes: derived,
      sourceKey: `u/${project.ownerId}/p/${project.id}/assets/${name}`,
      status,
      deletedAt: deleted ? new Date() : null,
      createdAt,
    },
  });
  if (!deleted) {
    const total = size + derived;
    await prisma.project.update({
      where: { id: project.id },
      data: { sizeBytes: { increment: total } },
    });
    await prisma.user.update({
      where: { id: project.ownerId },
      data: { storageUsedBytes: { increment: total } },
    });
  }
  return asset;
}

beforeEach(() => resetDatabase());

afterEach(() => {
  storage.configured = true;
});

afterAll(() => deleteObjects(uploaded));

afterAll(() => prisma.$disconnect());

describe("parseProjectQuery", () => {
  it("keeps known values and drops the rest", () => {
    expect(parseProjectQuery({ q: " promo ", sort: "-size", limit: "25", page: "2" })).toEqual({
      q: "promo",
      sort: "-size",
      pageSize: 25,
      page: 2,
    });
    const fallback = parseProjectQuery({ sort: "name", limit: "7", page: "-1" });
    expect(fallback).toEqual({
      q: undefined,
      sort: "-changed",
      pageSize: DEFAULT_PROJECT_PAGE_SIZE,
      page: 1,
    });
    expect(projectQueryParams(fallback).toString()).toBe("");
  });
});

describe("listAdminProjects", () => {
  it("finds projects of everyone by name, owner email or ID and counts live files", async () => {
    const ann = await createUser({ email: "ann@example.com" });
    const bob = await createUser({ email: "bob@example.com" });
    const promo = await createProject(ann.id, "Summer promo");
    const intro = await createProject(bob.id, "Intro");
    const gone = await createProject(bob.id, "Old promo");
    await prisma.project.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    await addFile(promo, { size: 5000n });
    await addFile(promo, { name: "b.mp4", size: 100n });
    await addFile(promo, { name: "c.mp4", deleted: true });
    await addFile(intro, { size: 10n });

    const all = await listAdminProjects({ sort: "-size" });
    expect(all.total).toBe(2);
    expect(
      all.projects.map((project) => [project.name, project.files, project.owner.email]),
    ).toEqual([
      ["Summer promo", 2, "ann@example.com"],
      ["Intro", 1, "bob@example.com"],
    ]);

    expect((await listAdminProjects({ q: "PROMO" })).projects.map((p) => p.id)).toEqual([promo.id]);
    expect((await listAdminProjects({ q: "bob@" })).projects.map((p) => p.id)).toEqual([intro.id]);
    expect((await listAdminProjects({ q: intro.id })).projects.map((p) => p.id)).toEqual([
      intro.id,
    ]);
  });

  it("pages and keeps the page inside the range", async () => {
    const user = await createUser();
    for (const name of ["A", "B", "C"]) await createProject(user.id, name);

    const second = await listAdminProjects({ sort: "created", pageSize: 2, page: 2 });
    expect(second).toMatchObject({ total: 3, page: 2, pages: 2, pageSize: 2 });
    expect(second.projects.map((project) => project.name)).toEqual(["C"]);
    expect((await listAdminProjects({ pageSize: 2, page: 9 })).page).toBe(2);
  });
});

describe("getAdminProject", () => {
  it("shows the live files in upload order and hides deleted projects", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await addFile(project, { name: "second.mp4", createdAt: new Date("2026-12-02T00:00:00Z") });
    await addFile(project, { name: "first.mp4", createdAt: new Date("2026-12-01T00:00:00Z") });
    await addFile(project, { name: "uploading.mp4", status: "UPLOADING" });
    await addFile(project, { name: "gone.mp4", deleted: true });

    const found = await getAdminProject(project.id);
    expect(found?.assets.map((asset) => [asset.originalName, asset.processing])).toEqual([
      ["first.mp4", "done"],
      ["second.mp4", "done"],
      ["uploading.mp4", null],
    ]);

    await prisma.project.update({ where: { id: project.id }, data: { deletedAt: new Date() } });
    expect(await getAdminProject(project.id)).toBeNull();
  });
});

describe("deleting", () => {
  it("deletes a project and gives the space back", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await addFile(project, { size: 3000n, derived: 500n });
    await addFile(project, { name: "b.mp4", size: 200n });

    const deleted = await deleteAdminProject(prisma, project.id);

    expect(deleted).toMatchObject({ ownerId: user.id, files: 2, freedBytes: 3700n });
    expect(
      (await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).deletedAt,
    ).not.toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      0n,
    );
    await expect(deleteAdminProject(prisma, project.id)).rejects.toMatchObject({ status: 404 });
  });

  it("deletes a ready file, but not one still uploading", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const file = await addFile(project, { size: 3000n, derived: 500n });
    await addFile(project, { name: "b.mp4", size: 200n });
    const uploading = await addFile(project, { name: "c.mp4", status: "UPLOADING", size: 0n });

    const deleted = await deleteAdminAsset(prisma, project.id, file.id);

    expect(deleted).toMatchObject({ ownerId: user.id, freedBytes: 3500n });
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).sizeBytes).toBe(
      200n,
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      200n,
    );
    await expect(deleteAdminAsset(prisma, project.id, file.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(deleteAdminAsset(prisma, project.id, uploading.id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("only touches files of that project", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const other = await createProject(user.id, "Other");
    const file = await addFile(other);

    await expect(deleteAdminAsset(prisma, project.id, file.id)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("adminDownloadLink", () => {
  it("signs a short link to the original under its own name", async () => {
    const user = await createUser({ email: "ann@example.com" });
    const project = await createProject(user.id, "Promo");
    const file = await addFile(project, { name: "Final cut.mp4" });
    await upload(file.sourceKey);

    const link = await adminDownloadLink(project.id, file.id);

    const url = new URL(link.url);
    expect(decodeURIComponent(url.pathname)).toContain(file.sourceKey);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("response-content-disposition")).toContain("Final cut.mp4");
    expect(link).toMatchObject({
      ownerId: user.id,
      ownerEmail: "ann@example.com",
      asset: { name: "Final cut.mp4" },
    });
  });

  it("refuses files that are still uploading", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const file = await addFile(project, { status: "UPLOADING" });

    await expect(adminDownloadLink(project.id, file.id)).rejects.toMatchObject({ status: 409 });
  });

  it("says when the original is missing from storage", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const file = await addFile(project);

    await expect(adminDownloadLink(project.id, file.id)).rejects.toMatchObject({
      status: 404,
      details: { code: "FILE_MISSING" },
    });
  });
});

describe("without file storage", () => {
  it("neither deletes nor gives download links, and leaves the database alone", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const file = await addFile(project, { size: 3000n });
    storage.configured = false;

    const refused = { status: 503, details: { code: "STORAGE_NOT_CONFIGURED" } };
    await expect(deleteAdminAsset(prisma, project.id, file.id)).rejects.toMatchObject(refused);
    await expect(deleteAdminProject(prisma, project.id)).rejects.toMatchObject(refused);
    await expect(adminDownloadLink(project.id, file.id)).rejects.toMatchObject(refused);

    expect(await prisma.asset.findUniqueOrThrow({ where: { id: file.id } })).toMatchObject({
      deletedAt: null,
    });
    expect(await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).toMatchObject({
      deletedAt: null,
      sizeBytes: 3000n,
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      3000n,
    );
  });
});
