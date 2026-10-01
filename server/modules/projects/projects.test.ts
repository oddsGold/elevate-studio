import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createUser, resetDatabase } from "@/test/db";
import {
  createProject,
  deleteProject,
  listProjects,
  renameProject,
  requireOwnedProject,
} from "./index";

const billing = vi.hoisted(() => ({ enabled: false }));

vi.mock("@/server/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("@/server/env")>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "BILLING_ENABLED" ? billing.enabled : Reflect.get(target, key),
    }),
  };
});

async function statusOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, code: err.details?.code };
    throw err;
  }
  return null;
}

beforeEach(async () => {
  billing.enabled = false;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("projects", () => {
  it("creates a project with a trimmed name or the default one", async () => {
    const user = await createUser();
    const named = await createProject(user.id, "  Promo video  ");
    const unnamed = await createProject(user.id);
    expect(named.name).toBe("Promo video");
    expect(unnamed.name).toBe("Untitled project");
    expect(named.ownerId).toBe(user.id);
    expect(named.dataRevision).toBe(0);
  });

  it("rejects a name longer than 100 characters", async () => {
    const user = await createUser();
    await expect(createProject(user.id, "x".repeat(101))).rejects.toThrow();
  });

  it("lists only the owner's projects that are not deleted, newest first", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const first = await createProject(me.id, "First");
    const second = await createProject(me.id, "Second");
    const removed = await createProject(me.id, "Removed");
    await createProject(other.id, "Not mine");
    await deleteProject(me.id, removed.id);
    await renameProject(me.id, first.id, "First renamed");

    const names = (await listProjects(me.id)).map((p) => p.name);
    expect(names).toEqual(["First renamed", second.name]);
  });

  it("hides other people's and deleted projects behind 404", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const theirs = await createProject(other.id, "Theirs");
    const mine = await createProject(me.id, "Mine");
    await deleteProject(me.id, mine.id);

    expect(await statusOf(requireOwnedProject(me.id, theirs.id))).toEqual({
      status: 404,
      code: undefined,
    });
    expect(await statusOf(requireOwnedProject(me.id, mine.id))).toMatchObject({ status: 404 });
    expect(await statusOf(requireOwnedProject(me.id, "missing"))).toMatchObject({ status: 404 });
    expect(await statusOf(renameProject(me.id, theirs.id, "Hacked"))).toMatchObject({
      status: 404,
    });
    expect(await statusOf(deleteProject(me.id, theirs.id))).toMatchObject({ status: 404 });
    expect((await requireOwnedProject(other.id, theirs.id)).name).toBe("Theirs");
  });

  it("soft-deletes so the row stays for later cleanup", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Old");
    await deleteProject(user.id, project.id);
    const row = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  describe("with billing enabled", () => {
    it("asks the access rules before creating", async () => {
      billing.enabled = true;
      const user = await createUser();

      expect(await statusOf(createProject(user.id, "No plan"))).toEqual({
        status: 402,
        code: "SUBSCRIPTION_REQUIRED",
      });

      await prisma.subscription.create({
        data: {
          userId: user.id,
          stripeSubscriptionId: "sub_test",
          planId: "PLUS",
          interval: "MONTH",
          status: "ACTIVE",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
          weekAnchorAt: new Date(),
        },
      });
      expect((await createProject(user.id, "Paid")).name).toBe("Paid");
      expect(await prisma.project.count({ where: { ownerId: user.id } })).toBe(1);
    });
  });
});
