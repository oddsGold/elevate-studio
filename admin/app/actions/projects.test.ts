import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null, storage: true }));
const files = vi.hoisted(() => ({
  deleteProjectFiles: vi.fn(async () => {}),
  deleteAssetFiles: vi.fn(async () => {}),
}));

vi.mock("@/server/modules/projects/removal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/modules/projects/removal")>()),
  deleteProjectFiles: files.deleteProjectFiles,
}));

vi.mock("@/server/modules/assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/modules/assets")>()),
  deleteAssetFiles: files.deleteAssetFiles,
}));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "R2_BUCKET" && !state.storage ? undefined : Reflect.get(target, key),
    }),
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Test browser" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { deleteFileAction, deleteProjectAction } = await import("./projects");

function admin(id: string, overrides: Partial<Admin> = {}): Admin {
  return {
    id,
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: ["projects.view", "projects.delete"],
    ...overrides,
  };
}

async function projectWithFile(email = "owner@example.com") {
  const owner = await createUser({ email, storageUsedBytes: 4000n });
  const project = await createProject(owner.id, "Promo");
  await prisma.project.update({ where: { id: project.id }, data: { sizeBytes: 4000n } });
  const file = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: owner.id,
      uploadedById: owner.id,
      kind: "VIDEO",
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 3000n,
      derivedSizeBytes: 1000n,
      sourceKey: `u/${owner.id}/p/${project.id}/assets/clip.mp4`,
      status: "READY",
    },
  });
  return { owner, project, file };
}

const entries = () => prisma.adminAuditEntry.findMany({ orderBy: { createdAt: "asc" } });

beforeEach(async () => {
  await resetDatabase();
  files.deleteProjectFiles.mockClear();
  files.deleteAssetFiles.mockClear();
  state.storage = true;
  const me = await createUser({ email: "admin@example.com" });
  state.admin = admin(me.id);
});

afterAll(() => prisma.$disconnect());

describe("project actions", () => {
  it("deletes a file, its storage objects and logs it on the owner", async () => {
    const { owner, project, file } = await projectWithFile();

    expect(await deleteFileAction(project.id, file.id, "Copyright claim")).toEqual({
      ok: true,
      data: null,
    });

    expect(files.deleteAssetFiles).toHaveBeenCalledWith(expect.objectContaining({ id: file.id }));
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).storageUsedBytes,
    ).toBe(0n);
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "project.deleteFile",
        targetType: "user",
        targetId: owner.id,
        targetLabel: "owner@example.com",
        reason: "Copyright claim",
        details: { project: "Promo", projectId: project.id, file: "Clip.mp4", freed: "4 KB" },
      }),
    ]);
  });

  it("deletes a project with its files", async () => {
    const { owner, project } = await projectWithFile();

    expect(await deleteProjectAction(project.id, "Asked by email")).toEqual({
      ok: true,
      data: { ownerId: owner.id },
    });

    expect(files.deleteProjectFiles).toHaveBeenCalledWith(owner.id, [project.id]);
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "project.delete",
        targetId: owner.id,
        reason: "Asked by email",
        details: { project: "Promo", projectId: project.id, files: 1, freed: "4 KB" },
      }),
    ]);
  });

  it("needs a reason and the permission, and keeps the files otherwise", async () => {
    const { project, file } = await projectWithFile();

    expect(await deleteProjectAction(project.id, " ")).toMatchObject({ ok: false });
    state.admin = admin(state.admin!.id, { permissions: ["projects.view"] });
    expect(await deleteFileAction(project.id, file.id, "Spam")).toEqual({
      ok: false,
      error: "Your role doesn't allow this",
    });

    expect(files.deleteProjectFiles).not.toHaveBeenCalled();
    expect(files.deleteAssetFiles).not.toHaveBeenCalled();
    expect(
      (await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).deletedAt,
    ).toBeNull();
    expect(await entries()).toEqual([]);
  });

  it("deletes nothing when file storage is not configured", async () => {
    const { owner, project, file } = await projectWithFile();
    state.storage = false;

    const refused = { ok: false, error: "File storage is not configured. Nothing was deleted." };
    expect(await deleteFileAction(project.id, file.id, "Spam")).toEqual(refused);
    expect(await deleteProjectAction(project.id, "Spam")).toEqual(refused);

    expect(files.deleteProjectFiles).not.toHaveBeenCalled();
    expect(files.deleteAssetFiles).not.toHaveBeenCalled();
    expect((await prisma.asset.findUniqueOrThrow({ where: { id: file.id } })).deletedAt).toBeNull();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).storageUsedBytes,
    ).toBe(4000n);
    expect(await entries()).toEqual([]);
  });
});
