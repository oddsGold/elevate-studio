import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as presign } from "@/app/api/upload/presign/route";
import { GET as editorProjects } from "@/app/api/editor/projects/route";
import { proxy } from "@/proxy";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import type { SystemSwitchKey } from "@/server/generated/prisma/client";
import { queueAssetProcessing } from "@/server/modules/processing";
import { claimProcessingJobs } from "@/server/modules/processing/claim";
import { QUEUED_LIMIT_MS, sweepProcessingJobs } from "@/server/modules/processing/sweep";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { getSwitches, listSwitches, PROCESSING_RESUME_GRACE_MS, setSwitch } from ".";

const auth = vi.hoisted(() => ({ userId: null as string | null, role: "USER" }));

vi.mock("@/server/auth", () => ({
  auth: {
    api: {
      getSession: async () =>
        auth.userId ? { user: { id: auth.userId, role: auth.role }, session: {} } : null,
    },
  },
}));

const NOW = new Date("2026-12-17T12:00:00Z");
const HOUR = 3600_000;
const noParams = { params: Promise.resolve({}) };

let sent: unknown[];

function turn(key: SystemSwitchKey, on: boolean, extra: { note?: string; at?: Date } = {}) {
  return setSwitch(prisma, { key, on, note: extra.note, byUserId: null }, extra.at ?? NOW);
}

async function createVideo() {
  const user = await createUser();
  const project = await createProject(user.id, "Promo");
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: user.id,
      uploadedById: user.id,
      kind: "VIDEO",
      originalName: "Clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1n,
      sourceKey: "unused",
      status: "READY",
    },
  });
  return { user, project, asset };
}

function pageRequest(path: string) {
  return new NextRequest(`http://localhost${path}`);
}

beforeEach(async () => {
  env.PROCESSING_HMAC_SECRET = "processing-secret-for-tests-0123456789";
  env.MEDIA_WORKER_URL = "https://media.example.test";
  auth.userId = null;
  auth.role = "USER";
  await resetDatabase();
  await getSwitches({ fresh: true });
  sent = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    return Response.json({ started: true }, { status: 202 });
  });
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.MEDIA_WORKER_URL = undefined;
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("emergency switches", () => {
  it("are all off until someone turns one on", async () => {
    expect(await getSwitches()).toEqual({
      signupClosed: false,
      uploadsPaused: false,
      processingPaused: false,
      processingResumedAt: null,
      maintenance: null,
    });
    expect((await listSwitches()).map((item) => [item.key, item.on])).toEqual([
      ["SIGNUP_CLOSED", false],
      ["UPLOADS_PAUSED", false],
      ["PROCESSING_PAUSED", false],
      ["MAINTENANCE", false],
    ]);
  });

  it("act right away on this server and keep who changed them", async () => {
    const admin = await createUser({ email: "admin@example.com" });
    await setSwitch(
      prisma,
      { key: "MAINTENANCE", on: true, note: "  Back by 23:00 UTC  ", byUserId: admin.id },
      NOW,
    );

    expect((await getSwitches()).maintenance).toEqual({ note: "Back by 23:00 UTC" });
    const maintenance = (await listSwitches()).find((item) => item.key === "MAINTENANCE");
    expect(maintenance).toMatchObject({ on: true, onAt: NOW, changedBy: "admin@example.com" });

    await setSwitch(prisma, { key: "MAINTENANCE", on: false, byUserId: admin.id }, NOW);
    expect((await getSwitches()).maintenance).toBeNull();
  });

  it("keep a note only for maintenance", async () => {
    await turn("UPLOADS_PAUSED", true, { note: "ignored" });
    const uploads = (await listSwitches()).find((item) => item.key === "UPLOADS_PAUSED");
    expect(uploads?.note).toBeNull();
  });

  it("refuse to turn on a switch that is already on", async () => {
    await turn("SIGNUP_CLOSED", true);
    await expect(turn("SIGNUP_CLOSED", true)).rejects.toMatchObject({ status: 409 });
    await expect(turn("UPLOADS_PAUSED", false)).rejects.toMatchObject({ status: 409 });
  });
});

describe("pausing uploads", () => {
  it("stops new uploads with a clear error", async () => {
    const { user, project } = await createVideo();
    auth.userId = user.id;
    await turn("UPLOADS_PAUSED", true);

    const response = await presign(
      new NextRequest("http://localhost/api/upload/presign", {
        method: "POST",
        body: JSON.stringify({
          filename: "voice.mp3",
          mimeType: "audio/mpeg",
          fileSize: 100,
          targetType: "editor-asset",
          targetId: project.id,
        }),
      }),
      noParams,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "UPLOADS_PAUSED" });
    expect(await prisma.upload.count()).toBe(0);
  });
});

describe("pausing processing", () => {
  it("queues new jobs without sending them anywhere", async () => {
    const { asset } = await createVideo();
    await turn("PROCESSING_PAUSED", true);

    const created = await queueAssetProcessing(asset);

    expect(created.length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    expect(await prisma.processingJob.count({ where: { status: "QUEUED" } })).toBe(created.length);
  });

  it("gives the worker no job while paused", async () => {
    const { asset } = await createVideo();
    const job = await prisma.processingJob.create({
      data: {
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type: "WAVEFORM",
      },
    });
    await turn("PROCESSING_PAUSED", true);

    expect((await claimProcessingJobs({ jobIds: [job.id] })).jobs).toEqual([]);
    expect(await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      status: "QUEUED",
      attempts: 0,
    });
  });

  it("doesn't fail jobs that waited through the pause, and sends them once resumed", async () => {
    const { asset } = await createVideo();
    const longAgo = new Date(NOW.getTime() - QUEUED_LIMIT_MS - HOUR);
    const job = await prisma.processingJob.create({
      data: {
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type: "WAVEFORM",
        createdAt: longAgo,
        dispatchedAt: new Date(NOW.getTime() - 60_000),
      },
    });
    await turn("PROCESSING_PAUSED", true, { at: longAgo });

    expect(await sweepProcessingJobs(NOW)).toMatchObject({ failed: 0, resent: 0 });
    expect(sent).toEqual([]);

    await turn("PROCESSING_PAUSED", false);
    expect(await sweepProcessingJobs(NOW)).toMatchObject({ failed: 0, resent: 1 });
    expect(sent).toEqual([{ assetId: asset.id, jobIds: [job.id] }]);
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe(
      "QUEUED",
    );

    const later = new Date(NOW.getTime() + PROCESSING_RESUME_GRACE_MS + 60_000);
    expect(await sweepProcessingJobs(later)).toMatchObject({ failed: 1 });
  });
});

describe("maintenance mode", () => {
  it("answers the editor with a maintenance error, but lets admins in", async () => {
    const user = await createUser();
    const admin = await createUser({ email: "admin@example.com" });
    await turn("MAINTENANCE", true, { note: "Back soon" });

    auth.userId = user.id;
    const blocked = await editorProjects(pageRequest("/api/editor/projects"), noParams);
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toMatchObject({ code: "MAINTENANCE", note: "Back soon" });

    auth.userId = admin.id;
    auth.role = "ADMIN";
    const allowed = await editorProjects(pageRequest("/api/editor/projects"), noParams);
    expect(allowed.status).toBe(200);
  });

  it("shows the maintenance page instead of the site, but not to admins", async () => {
    expect((await proxy(pageRequest("/pricing"))).headers.get("x-middleware-rewrite")).toBeNull();

    await turn("MAINTENANCE", true);
    for (const path of ["/", "/pricing", "/signup", "/projects/p1", "/editor"]) {
      const response = await proxy(pageRequest(path));
      expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost/maintenance");
    }

    const signIn = await proxy(pageRequest("/login"));
    expect(signIn.headers.get("x-middleware-rewrite")).toBeNull();

    const admin = await createUser({ email: "admin@example.com" });
    auth.userId = admin.id;
    auth.role = "ADMIN";
    const response = await proxy(pageRequest("/pricing"));
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });
});
