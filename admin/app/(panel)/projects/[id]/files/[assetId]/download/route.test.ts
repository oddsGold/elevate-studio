import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject } from "@/server/modules/projects";
import { deleteObjects, presignPut } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null, storage: true }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "R2_BUCKET" && !state.storage ? undefined : Reflect.get(target, key),
    }),
  };
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Test browser" }),
}));

vi.mock("@admin/server/session", async () => {
  const can = (admin: Admin, access: string) =>
    access === "owner" ? admin.owner : (admin.permissions as string[]).includes(access);
  return { can, getAdmin: async () => state.admin };
});

const { GET } = await import("./route");

function admin(overrides: Partial<Admin> = {}): Admin {
  return {
    id: "admin-1",
    email: "admin@example.com",
    name: "Ann",
    root: false,
    twoFactorEnabled: true,
    roleName: "Support",
    owner: false,
    permissions: ["projects.view", "projects.download"],
    ...overrides,
  };
}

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

async function file() {
  const owner = await createUser({ email: "owner@example.com" });
  const project = await createProject(owner.id, "Promo");
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: owner.id,
      uploadedById: owner.id,
      kind: "VIDEO",
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 2000n,
      sourceKey: `u/${owner.id}/p/${project.id}/assets/clip.mp4`,
      status: "READY",
    },
  });
  return { owner, project, asset };
}

const open = (projectId: string, assetId: string) =>
  GET(new Request(`http://localhost:3001/projects/${projectId}/files/${assetId}/download`), {
    params: Promise.resolve({ id: projectId, assetId }),
  });

const entries = () => prisma.adminAuditEntry.findMany();

beforeEach(async () => {
  await resetDatabase();
  state.admin = null;
  state.storage = true;
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("GET /projects/[id]/files/[assetId]/download", () => {
  it("hides files from admins who can't download or skipped two-factor", async () => {
    const { project, asset } = await file();
    for (const current of [
      null,
      admin({ permissions: ["projects.view"] }),
      admin({ twoFactorEnabled: false }),
    ]) {
      state.admin = current;
      expect((await open(project.id, asset.id)).status).toBe(404);
    }
    expect(await entries()).toEqual([]);
  });

  it("sends the admin to a short link and logs the download on the owner", async () => {
    const { owner, project, asset } = await file();
    await upload(asset.sourceKey);
    state.admin = admin();

    const response = await open(project.id, asset.id);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("X-Amz-Expires=300");
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "project.downloadFile",
        targetType: "user",
        targetId: owner.id,
        details: { project: "Promo", projectId: project.id, file: "Clip.mp4", size: "2 KB" },
        userAgent: "Test browser",
      }),
    ]);
  });

  it("gives no link to a file of another project and doesn't log the superadmin", async () => {
    const { project, asset } = await file();
    await upload(asset.sourceKey);
    const other = await createProject(project.ownerId, "Other");

    state.admin = admin();
    expect((await open(other.id, asset.id)).headers.get("location")).toBe(`/projects/${other.id}`);
    state.admin = admin({ root: true });
    expect((await open(project.id, asset.id)).status).toBe(303);
    expect(await entries()).toEqual([]);
  });

  it("sends the admin back to the project when the original is missing from storage", async () => {
    const { project, asset } = await file();
    state.admin = admin();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await open(project.id, asset.id);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `/projects/${project.id}?download=missing&file=${asset.id}`,
    );
    expect(warn).toHaveBeenCalled();
    expect(await entries()).toEqual([]);
    warn.mockRestore();
  });

  it("says so when file storage is not configured", async () => {
    const { project, asset } = await file();
    state.admin = admin();
    state.storage = false;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await open(project.id, asset.id);

    expect(response.headers.get("location")).toBe(
      `/projects/${project.id}?download=storage&file=${asset.id}`,
    );
    expect(await entries()).toEqual([]);
    error.mockRestore();
  });

  it("just reopens the project when the file was deleted meanwhile", async () => {
    const { project, asset } = await file();
    await prisma.asset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });
    state.admin = admin();

    const response = await open(project.id, asset.id);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/projects/${project.id}`);
  });
});
