import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { env } from "@/server/env";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { dispatchJobs, mediaWorkerConfigured } from "./dispatch";
import { RUNPOD_API_URL } from "./runpod";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyProcessingRequest } from "./signature";

const SECRET = "processing-secret-for-tests-0123456789";

let calls: { url: string; headers: Record<string, string>; body: string; signal: unknown }[];
let answer: (body: { assetId: string }) => Response | Promise<Response>;

const job = (id: string, assetId = "a1") => ({ id, assetId, type: "WAVEFORM" as const });

beforeEach(() => {
  env.PROCESSING_HMAC_SECRET = SECRET;
  env.MEDIA_WORKER_URL = "https://media.example.test";
  calls = [];
  answer = () => Response.json({ started: true }, { status: 202 });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body as string;
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body,
      signal: init.signal,
    });
    return answer(JSON.parse(body));
  });
});

afterEach(() => {
  env.PROCESSING_HMAC_SECRET = undefined;
  env.MEDIA_WORKER_URL = undefined;
  env.RUNPOD_API_KEY = undefined;
  env.RUNPOD_ENDPOINT_ID = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("dispatchJobs", () => {
  it("sends each file's jobs to the worker in one signed call", async () => {
    const sent = await dispatchJobs([job("j1"), job("j2"), job("j3", "a2"), job("j1")]);

    expect(sent.sort()).toEqual(["j1", "j2", "j3"]);
    expect(calls.map((call) => [call.url, call.body])).toEqual([
      ["https://media.example.test/jobs", '{"assetId":"a1","jobIds":["j1","j2"]}'],
      ["https://media.example.test/jobs", '{"assetId":"a2","jobIds":["j3"]}'],
    ]);
    for (const call of calls) {
      expect(
        verifyProcessingRequest({
          secret: SECRET,
          timestamp: call.headers[TIMESTAMP_HEADER],
          signature: call.headers[SIGNATURE_HEADER],
          body: call.body,
        }),
      ).toBe(true);
      expect(call.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("splits a file's jobs into calls the worker accepts", async () => {
    const jobs = Array.from({ length: 12 }, (_, i) => job(`j${i}`));

    await dispatchJobs(jobs);

    expect(calls.map((call) => JSON.parse(call.body).jobIds.length)).toEqual([10, 2]);
  });

  it("reports only the jobs the worker took and logs the rest", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = ({ assetId }) => {
      if (assetId === "a2") return Response.json({ error: "Unauthorized" }, { status: 401 });
      if (assetId === "a3") throw new Error("connect ECONNREFUSED");
      return Response.json({ started: true }, { status: 202 });
    };

    const sent = await dispatchJobs([job("j1"), job("j2", "a2"), job("j3", "a3")]);

    expect(sent).toEqual(["j1"]);
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the worker is not set up", async () => {
    env.MEDIA_WORKER_URL = undefined;

    expect(mediaWorkerConfigured()).toBe(false);
    expect(await dispatchJobs([job("j1")])).toEqual([]);
    expect(calls).toEqual([]);
  });

  describe("proxy jobs", () => {
    let runpod: { url: string; headers: Record<string, string>; body: string }[];

    async function createProxyJob() {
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
      return prisma.processingJob.create({
        data: { assetId: asset.id, projectId: project.id, userId: user.id, type: "PROXY" },
      });
    }

    beforeEach(async () => {
      await resetDatabase();
      env.RUNPOD_API_KEY = "runpod-key";
      env.RUNPOD_ENDPOINT_ID = "endpoint-1";
      runpod = [];
      const worker = fetch;
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        if (!url.startsWith(RUNPOD_API_URL)) return worker(url, init);
        runpod.push({
          url,
          headers: init.headers as Record<string, string>,
          body: init.body as string,
        });
        return Response.json({ id: `rp-${runpod.length}`, status: "IN_QUEUE" });
      });
    });

    it("sends proxy jobs to Runpod one by one and the rest to the worker", async () => {
      const first = await createProxyJob();
      const second = await createProxyJob();

      const sent = await dispatchJobs([
        { id: first.id, assetId: first.assetId, type: "PROXY" },
        { id: second.id, assetId: second.assetId, type: "PROXY" },
        job("j1"),
      ]);

      expect(sent.sort()).toEqual([first.id, second.id, "j1"].sort());
      expect(runpod.map((call) => [call.url, JSON.parse(call.body)])).toEqual(
        expect.arrayContaining([
          [`${RUNPOD_API_URL}/endpoint-1/run`, { input: { jobIds: [first.id] } }],
          [`${RUNPOD_API_URL}/endpoint-1/run`, { input: { jobIds: [second.id] } }],
        ]),
      );
      expect(runpod[0].headers.authorization).toBe("Bearer runpod-key");
      expect(calls.map((call) => call.body)).toEqual(['{"assetId":"a1","jobIds":["j1"]}']);
      const saved = await prisma.processingJob.findMany({ select: { runpodJobId: true } });
      expect(saved.map((row) => row.runpodJobId).sort()).toEqual(["rp-1", "rp-2"]);
    });

    it("sends range proxy jobs to Runpod too", async () => {
      const job = await createProxyJob();
      await prisma.processingJob.update({ where: { id: job.id }, data: { type: "PROXY_RANGE" } });

      expect(
        await dispatchJobs([{ id: job.id, assetId: job.assetId, type: "PROXY_RANGE" }]),
      ).toEqual([job.id]);
      expect(runpod.map((call) => JSON.parse(call.body))).toEqual([
        { input: { jobIds: [job.id] } },
      ]);
      expect(calls).toEqual([]);
    });

    it("leaves a proxy job waiting when Runpod refuses it", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const job = await createProxyJob();
      vi.stubGlobal("fetch", async () => Response.json({ error: "nope" }, { status: 401 }));

      expect(await dispatchJobs([{ id: job.id, assetId: job.assetId, type: "PROXY" }])).toEqual([]);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(
        (await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).runpodJobId,
      ).toBeNull();
    });

    it("does not send proxy jobs while Runpod is not set up", async () => {
      env.RUNPOD_API_KEY = undefined;
      env.RUNPOD_ENDPOINT_ID = undefined;
      const job = await createProxyJob();

      expect(await dispatchJobs([{ id: job.id, assetId: job.assetId, type: "PROXY" }])).toEqual([]);
      expect(runpod).toEqual([]);
    });
  });
});
