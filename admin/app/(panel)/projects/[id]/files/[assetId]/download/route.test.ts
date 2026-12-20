import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import type { Admin } from "@admin/server/session";

const state = vi.hoisted(() => ({ admin: null as Admin | null }));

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
});

afterAll(() => prisma.$disconnect());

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

  it("answers 404 for a file of another project and doesn't log the superadmin", async () => {
    const { project, asset } = await file();
    const other = await createProject(project.ownerId, "Other");

    state.admin = admin();
    expect((await open(other.id, asset.id)).status).toBe(404);
    state.admin = admin({ root: true });
    expect((await open(project.id, asset.id)).status).toBe(303);
    expect(await entries()).toEqual([]);
  });
});
