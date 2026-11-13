import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject } from "@/server/modules/projects";
import { deleteObjects } from "@/server/storage";
import { serviceAccountToken } from "@/server/service-account";
import { SERVICE_ACCOUNT_COOKIE } from "@/shared/constants/service-account";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { GET as session } from "./auth/session/route";
import { POST as processAsset } from "./editor/projects/[id]/assets/[assetId]/process/route";
import { POST as presignData } from "./editor/projects/[id]/data/presign/route";
import { GET as getProject } from "./editor/projects/[id]/route";
import { GET as listProjects, POST as createProjectRoute } from "./editor/projects/route";
import { GET as usage } from "./editor/usage/route";
import { POST as abortUpload } from "./upload/abort/route";
import { POST as completeUpload } from "./upload/complete/route";
import { POST as presignUpload } from "./upload/presign/route";

const state = vi.hoisted(() => ({ userId: null as string | null, billing: false }));

vi.mock("@/server/auth", () => ({
  auth: {
    api: {
      getSession: async () =>
        state.userId
          ? { user: { id: state.userId, email: "", name: "" }, session: { expiresAt: new Date() } }
          : null,
    },
  },
}));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  const { serviceAccountEnv } = await import("@/test/service-account");
  return {
    env: new Proxy(env, {
      get: (target, key) => {
        if (typeof key === "string" && key in serviceAccountEnv) {
          return serviceAccountEnv[key as keyof typeof serviceAccountEnv];
        }
        if (key === "BILLING_ENABLED") return state.billing;
        return Reflect.get(target, key);
      },
    }),
  };
});

vi.mock("@/server/modules/processing/dispatch", async (original) => ({
  ...(await original<typeof import("@/server/modules/processing/dispatch")>()),
  dispatchJobs: vi.fn(),
}));

const { SERVICE_ACCOUNT } = await import("@/test/service-account");

const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });
const uploaded: string[] = [];

function request(
  path: string,
  init: { method?: string; body?: unknown; token?: string | null } = {},
) {
  const token = init.token === undefined ? serviceAccountToken() : init.token;
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    headers: token ? { cookie: `${SERVICE_ACCOUNT_COOKIE}=${token}` } : {},
  });
}

async function ownersProject() {
  const owner = await createUser({ email: "owner@example.com" });
  const project = await createProject(owner.id, "Client edit");
  return { owner, project };
}

beforeEach(async () => {
  state.userId = null;
  state.billing = false;
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("service account", () => {
  it("is who the editor sees as signed in", async () => {
    const response = await session(request("/api/auth/session"), noParams);
    expect(await response.json()).toEqual({
      user: {
        id: SERVICE_ACCOUNT.id,
        name: "Service account",
        email: SERVICE_ACCOUNT.email,
        image: null,
      },
      expires: expect.any(String),
    });
  });

  it("is refused with a forged or expired cookie", async () => {
    const { project } = await ownersProject();
    const [expires, signature] = serviceAccountToken().split(".");
    for (const token of [
      `${Number(expires) + 60}.${signature}`,
      serviceAccountToken(Date.now() - 2 * 86_400_000),
    ]) {
      const response = await getProject(
        request(`/api/editor/projects/${project.id}`, { token }),
        withId(project.id),
      );
      expect(response.status).toBe(401);
    }
  });

  it("opens anyone's project without moving it in the owner's recent list", async () => {
    const { project } = await ownersProject();

    const response = await getProject(
      request(`/api/editor/projects/${project.id}`),
      withId(project.id),
    );

    expect(response.status).toBe(200);
    expect((await response.json()).project.id).toBe(project.id);
    const after = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(after.lastOpenedAt).toBeNull();
  });

  it("gets 404 for a deleted or missing project", async () => {
    const { project } = await ownersProject();
    await prisma.project.update({ where: { id: project.id }, data: { deletedAt: new Date() } });
    for (const id of [project.id, "missing"]) {
      const response = await getProject(request(`/api/editor/projects/${id}`), withId(id));
      expect(response.status).toBe(404);
    }
  });

  it("saves project data in the owner's storage", async () => {
    const { owner, project } = await ownersProject();

    const response = await presignData(
      request(`/api/editor/projects/${project.id}/data/presign`, { body: { baseRevision: 0 } }),
      withId(project.id),
    );

    expect(response.status).toBe(200);
    expect((await response.json()).r2Key).toMatch(new RegExp(`^u/${owner.id}/p/${project.id}/`));
  });

  it("uploads into the owner's project past the owner's limits and charges no processing", async () => {
    const { owner, project } = await ownersProject();
    state.billing = true;
    const body = mediaFile("mp3");
    const file = {
      filename: "voice.mp3",
      mimeType: "audio/mpeg",
      fileSize: body.length,
      targetType: "editor-asset",
      targetId: project.id,
    };

    state.userId = owner.id;
    const refused = await presignUpload(
      request("/api/upload/presign", { body: file, token: null }),
      noParams,
    );
    expect(refused.status).toBe(402);
    state.userId = null;

    const presigned = await presignUpload(request("/api/upload/presign", { body: file }), noParams);
    expect(presigned.status).toBe(200);
    const { uploadId, presignedUrl, r2Key } = await presigned.json();
    uploaded.push(r2Key);
    expect(r2Key).toMatch(new RegExp(`^u/${owner.id}/p/${project.id}/`));
    const put = await fetch(presignedUrl, {
      method: "PUT",
      body,
      headers: { "content-type": "audio/mpeg" },
    });
    expect(put.status).toBe(200);

    const completed = await completeUpload(
      request("/api/upload/complete", { body: { uploadId } }),
      noParams,
    );
    expect(completed.status).toBe(200);

    const asset = await prisma.asset.findFirstOrThrow({ where: { projectId: project.id } });
    expect(asset).toMatchObject({ ownerId: owner.id, uploadedById: owner.id, status: "READY" });
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).storageUsedBytes,
    ).toBe(BigInt(body.length));
    const jobs = await prisma.processingJob.findMany({ where: { assetId: asset.id } });
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((job) => job.userId === owner.id && !job.billable)).toBe(true);
  });

  it("aborts an upload it started in someone else's project", async () => {
    const { project } = await ownersProject();
    const presigned = await presignUpload(
      request("/api/upload/presign", {
        body: {
          filename: "a.png",
          mimeType: "image/png",
          fileSize: 10,
          targetType: "editor-asset",
          targetId: project.id,
        },
      }),
      noParams,
    );
    const { uploadId, r2Key } = await presigned.json();
    uploaded.push(r2Key);

    const aborted = await abortUpload(
      request("/api/upload/abort", { body: { uploadId } }),
      noParams,
    );
    expect(aborted.status).toBe(200);
    const missing = await abortUpload(
      request("/api/upload/abort", { body: { uploadId: "missing" } }),
      noParams,
    );
    expect(missing.status).toBe(404);
  });

  it("reprocesses a file without charging the owner", async () => {
    const { owner, project } = await ownersProject();
    const asset = await prisma.asset.create({
      data: {
        projectId: project.id,
        ownerId: owner.id,
        uploadedById: owner.id,
        kind: "AUDIO",
        originalName: "voice.mp3",
        mimeType: "audio/mpeg",
        sizeBytes: 10n,
        sourceKey: `u/${owner.id}/p/${project.id}/assets/x/source.mp3`,
        status: "READY",
      },
    });

    const response = await processAsset(
      request(`/api/editor/projects/${project.id}/assets/${asset.id}/process`, { body: {} }),
      { params: Promise.resolve({ id: project.id, assetId: asset.id }) },
    );

    expect(response.status).toBe(200);
    const [job] = await prisma.processingJob.findMany({ where: { assetId: asset.id } });
    expect(job).toMatchObject({ type: "WAVEFORM", userId: owner.id, billable: false });
  });

  it("has no projects of its own", async () => {
    await ownersProject();
    const created = await createProjectRoute(
      request("/api/editor/projects", { body: {} }),
      noParams,
    );
    expect(created.status).toBe(403);
    const listed = await listProjects(request("/api/editor/projects"), noParams);
    expect(await listed.json()).toEqual({ projects: [] });
    expect(await prisma.project.count()).toBe(1);
  });

  it("has no usage limits", async () => {
    state.billing = true;
    const response = await usage(request("/api/editor/usage"), noParams);
    expect(await response.json()).toEqual({
      usage: {
        billingEnabled: true,
        status: "ACTIVE",
        usedShare: 0,
        heldShare: 0,
        canUseAi: true,
        canProcess: true,
        canCreate: true,
        resetsAt: null,
      },
    });
  });
});
