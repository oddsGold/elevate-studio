import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { deleteObjects, headObject, presignPut } from "@/server/storage";
import { projectPrefix } from "@/server/storage/keys";
import { createUser, resetDatabase } from "@/test/db";

const overrides = vi.hoisted((): Record<string, unknown> => ({
  BILLING_ENABLED: true,
  BETTER_AUTH_URL: "https://app.example.com",
}));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        typeof key === "string" && key in overrides ? overrides[key] : Reflect.get(target, key),
    }),
  };
});

const sendEmail = vi.hoisted(() =>
  vi.fn<(email: { to: string; subject: string; text: string }) => Promise<void>>(async () => {}),
);

vi.mock("@/server/mail", () => ({ sendEmail }));

const { deleteFilesOfEndedAccess, userFilesDeletion } = await import("./index");

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-21T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * DAY_MS);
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

async function addProject(ownerId: string, name: string, sizeBytes: bigint) {
  const project = await prisma.project.create({ data: { ownerId, name, sizeBytes } });
  await prisma.user.update({
    where: { id: ownerId },
    data: { storageUsedBytes: { increment: sizeBytes } },
  });
  const key = `${projectPrefix(ownerId, project.id)}data/0-a.json`;
  await upload(key);
  return { ...project, key };
}

function subscribe(
  userId: string,
  status: "ACTIVE" | "CANCELED" | "EXPIRED",
  filesDeleteAt: Date | null,
) {
  return prisma.subscription.create({
    data: {
      userId,
      providerSubscriptionId: `mem_${userId}`,
      planId: "PLUS",
      interval: "MONTH",
      status,
      currentPeriodStart: day(-40),
      currentPeriodEnd: day(-10),
      weekAnchorAt: day(-40),
      filesDeleteAt,
    },
  });
}

const subjects = () => sendEmail.mock.calls.map(([email]) => `${email.to}: ${email.subject}`);

beforeEach(async () => {
  await resetDatabase();
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  overrides.BILLING_ENABLED = true;
});

afterEach(async () => {
  await deleteObjects(uploaded.splice(0));
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("deleting files after the subscription ends", () => {
  it("warns once, reminds the day before, then deletes every project and its files", async () => {
    const user = await createUser({ email: "gone@example.com" });
    await subscribe(user.id, "CANCELED", day(5));
    const first = await addProject(user.id, "Trip", 3_000_000n);
    const second = await addProject(user.id, "", 2_000_000n);

    expect(await deleteFilesOfEndedAccess(NOW)).toEqual({ warned: 1, deleted: 0, failed: 0 });
    expect(await deleteFilesOfEndedAccess(day(1))).toEqual({ warned: 0, deleted: 0, failed: 0 });
    expect(await deleteFilesOfEndedAccess(day(4.5))).toEqual({ warned: 1, deleted: 0, failed: 0 });
    expect(subjects()).toEqual([
      "gone@example.com: Your ElevateStudio projects will be deleted on December 26, 2026",
      "gone@example.com: Your ElevateStudio projects will be deleted tomorrow",
    ]);
    expect(sendEmail.mock.calls[0][0].text).toContain("Your ElevateStudio subscription has ended.");
    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(2);

    expect(await deleteFilesOfEndedAccess(day(5))).toEqual({ warned: 0, deleted: 1, failed: 0 });

    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(0);
    expect(await headObject(first.key)).toBeNull();
    expect(await headObject(second.key)).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).storageUsedBytes).toBe(
      0n,
    );
    expect(await prisma.storageDeletion.findMany()).toEqual([
      expect.objectContaining({
        userId: user.id,
        reason: "ACCESS_ENDED",
        projects: 2,
        bytes: 5_000_000n,
        projectNames: ["Trip", "Untitled"],
      }),
    ]);
    expect(subjects().at(-1)).toBe("gone@example.com: Your ElevateStudio projects were deleted");
    expect(sendEmail.mock.calls.at(-1)?.[0].text).toContain("2 projects and their files (5 MB)");

    expect(await deleteFilesOfEndedAccess(day(6))).toEqual({ warned: 0, deleted: 0, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });

  it("sends only the reminder when less than a day is left", async () => {
    const user = await createUser();
    await subscribe(user.id, "EXPIRED", day(0.5));
    await addProject(user.id, "Late", 1n);

    await deleteFilesOfEndedAccess(NOW);

    expect(subjects()).toEqual([
      `${user.email}: Your ElevateStudio projects will be deleted tomorrow`,
    ]);
  });

  it("never deletes without a warning sent at least a day before", async () => {
    const user = await createUser({ email: "late@example.com" });
    await subscribe(user.id, "CANCELED", day(-10));
    await addProject(user.id, "Old", 1n);

    expect(await deleteFilesOfEndedAccess(NOW)).toEqual({ warned: 1, deleted: 0, failed: 0 });
    expect(subjects()).toEqual([
      "late@example.com: Your ElevateStudio projects will be deleted tomorrow",
    ]);
    expect(sendEmail.mock.calls[0][0].text).toContain("kept until December 22, 2026");
    expect(await deleteFilesOfEndedAccess(day(0.5))).toEqual({ warned: 0, deleted: 0, failed: 0 });
    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(1);

    expect(await deleteFilesOfEndedAccess(day(1))).toEqual({ warned: 0, deleted: 1, failed: 0 });
    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(0);
  });

  it("tries the email again next time when it can't be sent", async () => {
    const user = await createUser();
    await subscribe(user.id, "CANCELED", day(5));
    await addProject(user.id, "Retry", 1n);
    sendEmail.mockRejectedValueOnce(new Error("Resend is down"));

    expect(await deleteFilesOfEndedAccess(NOW)).toEqual({ warned: 0, deleted: 0, failed: 1 });
    expect(await prisma.emailLog.count()).toBe(0);
    expect(await deleteFilesOfEndedAccess(NOW)).toEqual({ warned: 1, deleted: 0, failed: 0 });
    expect(await prisma.emailLog.count()).toBe(1);
  });

  it("keeps the files of people who subscribed again or have free access", async () => {
    const back = await createUser({ email: "back@example.com" });
    await subscribe(back.id, "ACTIVE", null);
    await addProject(back.id, "Kept", 1n);
    const granted = await createUser({ email: "granted@example.com" });
    await subscribe(granted.id, "CANCELED", day(-1));
    await prisma.accessGrant.create({ data: { email: granted.email, planId: "PRO" } });
    await addProject(granted.id, "Kept too", 1n);

    expect(await deleteFilesOfEndedAccess(NOW)).toEqual({ warned: 0, deleted: 0, failed: 0 });
    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(2);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("deletes files 7 days after free access ends", async () => {
    const user = await createUser({ email: "friend@example.com" });
    await prisma.accessGrant.create({
      data: { email: user.email, planId: "PRO", startsAt: day(-30), revokedAt: day(-2) },
    });
    await addProject(user.id, "Free work", 10n);

    expect(await userFilesDeletion(user.id, NOW)).toEqual({ at: day(5), cause: "FREE_ACCESS" });
    await deleteFilesOfEndedAccess(NOW);
    expect(sendEmail.mock.calls[0][0].text).toContain(
      "Your free access to ElevateStudio has ended.",
    );

    expect(await deleteFilesOfEndedAccess(day(5))).toMatchObject({ deleted: 1 });
    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(0);
  });

  it("does nothing while billing is off", async () => {
    const user = await createUser();
    await subscribe(user.id, "CANCELED", day(-1));
    await addProject(user.id, "Safe", 1n);
    overrides.BILLING_ENABLED = false;

    expect(await deleteFilesOfEndedAccess(NOW)).toEqual({ warned: 0, deleted: 0, failed: 0 });
    expect(await userFilesDeletion(user.id, NOW)).toBeNull();
    expect(await prisma.project.count({ where: { deletedAt: null } })).toBe(1);
  });
});
