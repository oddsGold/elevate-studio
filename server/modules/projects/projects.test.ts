import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createUser, resetDatabase } from "@/test/db";
import {
  createProject,
  deleteProject,
  listProjects,
  listRecentProjects,
  openProject,
  renameProject,
  requireOwnedProject,
  updateProjectMetadata,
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

  it("covers a project with the poster of its earliest video that is still there", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Covered");
    const empty = await createProject(user.id, "Empty");
    const asset = (data: {
      kind: "VIDEO" | "IMAGE";
      posterKey: string | null;
      createdAt: Date;
      deletedAt?: Date;
    }) =>
      prisma.asset.create({
        data: {
          projectId: project.id,
          ownerId: user.id,
          uploadedById: user.id,
          originalName: "clip.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1n,
          sourceKey: `source-${data.createdAt.getTime()}`,
          status: "READY",
          ...data,
        },
      });
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 3, 10, minute));
    await asset({ kind: "IMAGE", posterKey: "image.jpg", createdAt: at(0) });
    await asset({ kind: "VIDEO", posterKey: "gone.jpg", createdAt: at(1), deletedAt: at(9) });
    await asset({ kind: "VIDEO", posterKey: null, createdAt: at(2) });
    await asset({ kind: "VIDEO", posterKey: "later.jpg", createdAt: at(4) });
    await asset({ kind: "VIDEO", posterKey: "first.jpg", createdAt: at(3) });

    const covers = Object.fromEntries((await listProjects(user.id)).map((p) => [p.id, p.coverKey]));
    expect(covers).toEqual({ [project.id]: "first.jpg", [empty.id]: null });
  });

  it("prefers the cover the editor uploaded over the first video's poster", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Covered");
    await prisma.asset.create({
      data: {
        projectId: project.id,
        ownerId: user.id,
        uploadedById: user.id,
        kind: "VIDEO",
        originalName: "clip.mp4",
        mimeType: "video/mp4",
        sizeBytes: 1n,
        sourceKey: "source-covered",
        status: "READY",
        posterKey: "poster.jpg",
      },
    });
    await prisma.project.update({ where: { id: project.id }, data: { thumbKey: "cover.webp" } });

    const [listed] = await listProjects(user.id);
    expect(listed.coverKey).toBe("cover.webp");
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

  it("lists recently opened projects first, then the rest by last change", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const a = await createProject(me.id, "A");
    const b = await createProject(me.id, "B");
    const c = await createProject(me.id, "C");
    await createProject(other.id, "Not mine");
    await openProject(me.id, a.id);
    await openProject(me.id, b.id);

    expect((await listRecentProjects(me.id)).map((p) => p.id)).toEqual([b.id, a.id, c.id]);
  });

  it("records the opening without changing the modified date", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Opened");
    const opened = await openProject(user.id, project.id);
    expect(opened.lastOpenedAt).toBeInstanceOf(Date);
    expect(opened.updatedAt).toEqual(project.updatedAt);
  });

  it("updates the name and duration from the editor", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Before");

    const updated = await updateProjectMetadata(user.id, project.id, {
      name: " After ",
      durationMs: 65_000.4,
    });
    expect(updated).toMatchObject({ name: "After", durationMs: 65_000 });

    const unchanged = await updateProjectMetadata(user.id, project.id, {});
    expect(unchanged).toMatchObject({ name: "After", durationMs: 65_000 });

    await expect(updateProjectMetadata(user.id, project.id, { durationMs: -1 })).rejects.toThrow();
  });

  it("hides other people's projects from the editor functions", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const theirs = await createProject(other.id, "Theirs");
    expect(await statusOf(openProject(me.id, theirs.id))).toMatchObject({ status: 404 });
    expect(
      await statusOf(updateProjectMetadata(me.id, theirs.id, { name: "Hacked" })),
    ).toMatchObject({ status: 404 });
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
          providerSubscriptionId: "mem_test",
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
