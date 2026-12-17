import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import type { ManageApi } from "@/server/modules/billing/manage";
import { otherClaims } from "@/server/modules/billing/trial-claims";
import type { WhopMembership } from "@/server/modules/billing/sync";
import { createProject } from "@/server/modules/projects";
import { getDashboard } from "@/server/modules/stats";
import { deleteObjects, headObject, presignPut } from "@/server/storage";
import { userPrefix } from "@/server/storage/keys";
import { createUser, resetDatabase } from "@/test/db";
import {
  DELETION_BLOCK_REASON,
  PURGE_AGAIN_AFTER_MS,
  deleteAccount,
  purgeDeletedStorage,
} from "./deletion";

const NOW = new Date("2026-12-16T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const written: string[] = [];

async function putFile(key: string, body = "x".repeat(100)) {
  written.push(key);
  const url = await presignPut(key, { contentType: "application/octet-stream" });
  const response = await fetch(url, {
    method: "PUT",
    body,
    headers: { "content-type": "application/octet-stream" },
  });
  if (!response.ok) throw new Error(`PUT ${key} failed: ${response.status}`);
  return key;
}

function membership(userId: string, status = "active"): WhopMembership {
  return {
    id: "mem_a",
    status,
    variant_id: "plan_unknown",
    member_id: "mber_1",
    user_id: "user_1",
    metadata: { elevate_user_id: userId },
    cancel_at_period_end: false,
    current_period_start: new Date(NOW.getTime() - 3 * DAY).toISOString(),
    current_period_end: new Date(NOW.getTime() + 27 * DAY).toISOString(),
    canceled_at: null,
    created_at: new Date(NOW.getTime() - 3 * DAY).toISOString(),
  } as WhopMembership;
}

function fakeApi(userId: string, { fail = false, status = "active" } = {}) {
  let live = membership(userId, status);
  return {
    retrieveMembership: vi.fn(async () => live),
    cancelMembership: vi.fn(async () => {
      if (fail) throw new Error("Whop is down");
      live = { ...live, status: "canceled", canceled_at: NOW.toISOString() };
    }),
  } as unknown as ManageApi & {
    cancelMembership: ReturnType<typeof vi.fn>;
  };
}

async function subscribe(userId: string) {
  await prisma.subscription.create({
    data: {
      userId,
      providerSubscriptionId: "mem_a",
      planId: "PLUS",
      interval: "MONTH",
      status: "ACTIVE",
      currentPeriodStart: new Date(NOW.getTime() - 3 * DAY),
      currentPeriodEnd: new Date(NOW.getTime() + 27 * DAY),
      weekAnchorAt: new Date(NOW.getTime() - 3 * DAY),
    },
  });
}

async function addProcessing(userId: string) {
  const project = await createProject(userId, "Promo");
  const asset = await prisma.asset.create({
    data: {
      projectId: project.id,
      ownerId: userId,
      uploadedById: userId,
      kind: "VIDEO",
      originalName: "clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 100n,
      sourceKey: `${userPrefix(userId)}p/${project.id}/assets/a/source.mp4`,
      status: "READY",
    },
  });
  const startedAt = new Date(NOW.getTime() - 2 * HOUR);
  await prisma.processingJob.createMany({
    data: [
      {
        assetId: asset.id,
        projectId: project.id,
        userId,
        type: "PROXY",
        status: "SUCCEEDED",
        startedAt,
        finishedAt: new Date(startedAt.getTime() + 600_000),
      },
      {
        assetId: asset.id,
        projectId: project.id,
        userId,
        type: "THUMBNAIL",
        status: "SUCCEEDED",
        startedAt: new Date(startedAt.getTime() + 1000),
        finishedAt: new Date(startedAt.getTime() + 61_000),
      },
    ],
  });
  return project;
}

const processingCost = async () => {
  const dashboard = await getDashboard(30, NOW);
  return dashboard.days.map((day) => [day.day, day.cloudflareMicroUsd, day.runpodMicroUsd]);
};

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(written);
  await prisma.$disconnect();
});

describe("deleting an account", () => {
  it("deletes the account and all its files, and leaves other users alone", async () => {
    const user = await createUser({ storageUsedBytes: 300n });
    const other = await createUser();
    const project = await addProcessing(user.id);
    const files = [
      await putFile(`${userPrefix(user.id)}p/${project.id}/assets/a/source.mp4`),
      await putFile(`${userPrefix(user.id)}p/${project.id}/assets/a/proxy.mp4`),
      await putFile(`${userPrefix(user.id)}p/${project.id}/data/1.json`),
    ];
    const kept = await putFile(`${userPrefix(other.id)}p/x/data/1.json`);
    await prisma.session.create({
      data: { id: "s1", token: "t1", userId: user.id, expiresAt: new Date(NOW.getTime() + DAY) },
    });

    const result = await deleteAccount(
      prisma,
      { userId: user.id, byUserId: other.id },
      undefined,
      NOW,
    );

    expect(result).toMatchObject({
      user: { id: user.id, email: user.email },
      files: 3,
      bytes: 300n,
      cancelledMembership: null,
      grantsRevoked: 0,
    });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await prisma.project.count({ where: { ownerId: user.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    for (const key of files) expect(await headObject(key)).toBeNull();
    expect(await headObject(kept)).not.toBeNull();
    expect(await prisma.user.findUnique({ where: { id: other.id } })).not.toBeNull();
  });

  it("keeps the processing cost on the dashboard", async () => {
    const user = await createUser();
    await addProcessing(user.id);
    const before = await processingCost();
    expect(before.some(([, cloudflare, runpod]) => Number(cloudflare) + Number(runpod) > 0)).toBe(
      true,
    );

    const result = await deleteAccount(prisma, { userId: user.id, byUserId: null }, undefined, NOW);

    expect(result.processingMicroUsd).toBeGreaterThan(0);
    expect(await processingCost()).toEqual(before);
  });

  it("keeps the used trial, so the same card can't start another one", async () => {
    const user = await createUser();
    await prisma.trialClaim.create({
      data: {
        userId: user.id,
        provider: "WHOP",
        providerSubscriptionId: "mem_old",
        whopMemberId: "mber_1",
        cardFingerprint: "fp_1",
      },
    });

    await deleteAccount(prisma, { userId: user.id, byUserId: null }, undefined, NOW);

    const next = await createUser();
    const claim = await prisma.trialClaim.findFirst({
      where: { AND: [otherClaims(next.id), { cardFingerprint: "fp_1" }] },
    });
    expect(claim).toMatchObject({ userId: null, providerSubscriptionId: "mem_old" });
  });

  it("takes away free access given to the email", async () => {
    const user = await createUser();
    await prisma.accessGrant.createMany({
      data: [
        { email: user.email, planId: "PRO" },
        { email: user.email, planId: "PLUS", endsAt: new Date(NOW.getTime() - DAY) },
      ],
    });

    const result = await deleteAccount(prisma, { userId: user.id, byUserId: null }, undefined, NOW);

    expect(result.grantsRevoked).toBe(1);
    const grants = await prisma.accessGrant.findMany({ orderBy: { planId: "asc" } });
    expect(grants.map((grant) => [grant.planId, grant.revokedAt])).toEqual([
      ["PLUS", null],
      ["PRO", NOW],
    ]);
  });

  it("cancels a live subscription in Whop first", async () => {
    const user = await createUser();
    await subscribe(user.id);
    const api = fakeApi(user.id);

    const result = await deleteAccount(prisma, { userId: user.id, byUserId: null }, api, NOW);

    expect(api.cancelMembership).toHaveBeenCalledWith("mem_a");
    expect(result.cancelledMembership).toBe("mem_a");
    expect(await prisma.subscription.count()).toBe(0);
  });

  it("deletes nothing when Whop doesn't cancel the subscription", async () => {
    const user = await createUser();
    await subscribe(user.id);
    const key = await putFile(`${userPrefix(user.id)}p/p1/data/1.json`);

    await expect(
      deleteAccount(
        prisma,
        { userId: user.id, byUserId: null },
        fakeApi(user.id, { fail: true }),
        NOW,
      ),
    ).rejects.toThrow("Whop is down");

    const left = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(left.blockedAt).toBeNull();
    expect(await headObject(key)).not.toBeNull();
    expect(await prisma.storagePurge.count()).toBe(0);
  });

  it("goes on when Whop has already ended the subscription", async () => {
    const user = await createUser();
    await subscribe(user.id);
    const api = fakeApi(user.id, { fail: true, status: "canceled" });

    const result = await deleteAccount(prisma, { userId: user.id, byUserId: null }, api, NOW);

    expect(api.cancelMembership).toHaveBeenCalledWith("mem_a");
    expect(result.cancelledMembership).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
  });

  it("refuses admins", async () => {
    const user = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });

    await expect(
      deleteAccount(prisma, { userId: user.id, byUserId: null }, undefined, NOW),
    ).rejects.toMatchObject({ status: 409, details: { code: "IS_ADMIN" } });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).not.toBeNull();
  });

  it("finishes the job when it runs again after a failure", async () => {
    const user = await createUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { blockedAt: NOW, blockReason: DELETION_BLOCK_REASON },
    });
    await prisma.storagePurge.create({
      data: { prefix: userPrefix(user.id), runAfter: new Date(NOW.getTime() + HOUR) },
    });
    const key = await putFile(`${userPrefix(user.id)}p/p1/data/1.json`);

    const result = await deleteAccount(prisma, { userId: user.id, byUserId: null }, undefined, NOW);

    expect(result.files).toBe(1);
    expect(await headObject(key)).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
  });
});

describe("purging deleted storage again", () => {
  it("removes files written after the account was deleted, once it's due", async () => {
    const user = await createUser();
    await deleteAccount(prisma, { userId: user.id, byUserId: null }, undefined, NOW);
    const late = await putFile(`${userPrefix(user.id)}p/p1/assets/a/thumb.jpg`);

    expect(await purgeDeletedStorage(new Date(NOW.getTime() + HOUR))).toEqual({
      prefixes: 0,
      failed: 0,
      files: 0,
    });
    expect(await headObject(late)).not.toBeNull();

    const due = new Date(NOW.getTime() + PURGE_AGAIN_AFTER_MS);
    expect(await purgeDeletedStorage(due)).toEqual({ prefixes: 1, failed: 0, files: 1 });
    expect(await headObject(late)).toBeNull();
    expect(await prisma.storagePurge.count()).toBe(0);
  });
});
