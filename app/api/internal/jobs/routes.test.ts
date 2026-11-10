import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { createProject } from "@/server/modules/projects";
import { MAX_JOB_ATTEMPTS } from "@/server/modules/processing/complete";
import { signProcessingRequest } from "@/server/modules/processing/signature";
import { createUser, resetDatabase } from "@/test/db";
import { POST as complete } from "./[id]/complete/route";
import { POST as claim } from "./claim/route";
import { POST as heartbeat } from "./heartbeat/route";

vi.mock("@/server/modules/processing/dispatch", async (original) => ({
  ...(await original<typeof import("@/server/modules/processing/dispatch")>()),
  dispatchJobs: vi.fn(),
}));

const SECRET = "processing-secret-for-tests-0123456789";
const now = () => Math.floor(Date.now() / 1000);

async function createJob() {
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
      sizeBytes: 0n,
      sourceKey: "unused",
      status: "READY",
    },
  });
  return prisma.processingJob.create({
    data: { assetId: asset.id, projectId: project.id, userId: user.id, type: "WAVEFORM" },
  });
}

function call(
  id: string,
  body: string,
  headers: { timestamp?: string; signature?: string } | "signed" = "signed",
) {
  const timestamp = String(now());
  const signed =
    headers === "signed"
      ? { timestamp, signature: signProcessingRequest(SECRET, timestamp, body) }
      : headers;
  const request = new NextRequest(`http://localhost/api/internal/jobs/${id}/complete`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      ...(signed.timestamp ? { "x-elevate-timestamp": signed.timestamp } : {}),
      ...(signed.signature ? { "x-elevate-signature": signed.signature } : {}),
    },
  });
  return complete(request, { params: Promise.resolve({ id }) });
}

const failed = JSON.stringify({ status: "failed", error: "ffmpeg exited with 1" });

beforeEach(async () => {
  env.PROCESSING_HMAC_SECRET = SECRET;
  await resetDatabase();
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/internal/jobs/:id/complete", () => {
  it("finishes a job when the call is signed", async () => {
    const job = await createJob();
    await prisma.processingJob.update({
      where: { id: job.id },
      data: { status: "RUNNING", attempts: MAX_JOB_ATTEMPTS },
    });

    const response = await call(job.id, failed);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ job: { id: job.id, status: "FAILED" } });
    expect(await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      status: "FAILED",
      error: "ffmpeg exited with 1",
    });
  });

  it("refuses calls that are not signed with the secret", async () => {
    const job = await createJob();
    const timestamp = String(now());
    const stale = String(now() - 301);
    const sign = (secret: string, at: string, body = failed) =>
      signProcessingRequest(secret, at, body);

    for (const headers of [
      {},
      { timestamp },
      { signature: sign(SECRET, timestamp) },
      { timestamp, signature: sign("other-secret-0123456789-0123456789", timestamp) },
      { timestamp, signature: sign(SECRET, timestamp, "{}") },
      { timestamp: stale, signature: sign(SECRET, stale) },
    ]) {
      const response = await call(job.id, failed, headers);
      expect(response.status).toBe(401);
    }
    expect(await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      status: "QUEUED",
    });
  });

  it("does not exist without a secret", async () => {
    const job = await createJob();
    env.PROCESSING_HMAC_SECRET = undefined;

    expect((await call(job.id, failed)).status).toBe(404);
  });

  it("answers 400 for invalid bodies and 404 for unknown jobs", async () => {
    const job = await createJob();

    expect((await call(job.id, "not json")).status).toBe(400);
    expect((await call(job.id, JSON.stringify({ status: "failed" }))).status).toBe(400);
    expect((await call("missing", failed)).status).toBe(404);
  });

  it("answers 422 with a code when the result is missing", async () => {
    const job = await createJob();

    const response = await call(job.id, JSON.stringify({ status: "succeeded" }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "OUTPUT_MISSING" });
  });
});

describe("POST /api/internal/jobs/claim", () => {
  function callClaim(body: string, signed = true) {
    const timestamp = String(now());
    const request = new NextRequest("http://localhost/api/internal/jobs/claim", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-elevate-timestamp": timestamp,
        ...(signed
          ? { "x-elevate-signature": signProcessingRequest(SECRET, timestamp, body) }
          : {}),
      },
    });
    return claim(request, { params: Promise.resolve({}) });
  }

  it("starts the jobs when the call is signed", async () => {
    const job = await createJob();
    const body = JSON.stringify({ jobIds: [job.id] });

    expect((await callClaim(body, false)).status).toBe(401);
    expect(await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      status: "QUEUED",
    });

    const response = await callClaim(body);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      asset: { id: job.assetId, kind: "VIDEO" },
      source: expect.stringContaining("http"),
      jobs: [{ id: job.id, type: "WAVEFORM", upload: { url: expect.stringContaining("http") } }],
    });
    expect(await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      status: "RUNNING",
    });
  });

  it("answers 400 for invalid bodies and 404 for unknown jobs", async () => {
    expect((await callClaim("not json")).status).toBe(400);
    expect((await callClaim(JSON.stringify({ jobIds: [] }))).status).toBe(400);
    expect((await callClaim(JSON.stringify({ jobIds: ["missing"] }))).status).toBe(404);
  });
});

describe("POST /api/internal/jobs/heartbeat", () => {
  function callHeartbeat(body: string, signed = true) {
    const timestamp = String(now());
    const request = new NextRequest("http://localhost/api/internal/jobs/heartbeat", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-elevate-timestamp": timestamp,
        ...(signed
          ? { "x-elevate-signature": signProcessingRequest(SECRET, timestamp, body) }
          : {}),
      },
    });
    return heartbeat(request, { params: Promise.resolve({}) });
  }

  it("notes that the worker is still busy with its running jobs", async () => {
    const running = await createJob();
    const queued = await createJob();
    const before = new Date(Date.now() - 10 * 60_000);
    await prisma.processingJob.update({
      where: { id: running.id },
      data: { status: "RUNNING", startedAt: before, heartbeatAt: before },
    });
    const body = JSON.stringify({ jobIds: [running.id, queued.id, "missing"] });

    expect((await callHeartbeat(body, false)).status).toBe(401);
    const response = await callHeartbeat(body);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ updated: 1 });
    const beat = await prisma.processingJob.findUniqueOrThrow({ where: { id: running.id } });
    expect(beat.heartbeatAt!.getTime()).toBeGreaterThan(before.getTime());
    expect(
      (await prisma.processingJob.findUniqueOrThrow({ where: { id: queued.id } })).heartbeatAt,
    ).toBeNull();
  });

  it("answers 400 for invalid bodies", async () => {
    expect((await callHeartbeat("not json")).status).toBe(400);
    expect((await callHeartbeat(JSON.stringify({ jobIds: [] }))).status).toBe(400);
  });
});
