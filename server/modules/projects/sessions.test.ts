import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createUser, resetDatabase } from "@/test/db";
import { createProject, deleteProject } from "./index";
import {
  EDIT_SESSION_LIVE_MS,
  EDIT_SESSION_STALE_MS,
  leaveEditSession,
  touchEditSession,
} from "./sessions";

const at = (ms: number) => new Date(Date.UTC(2026, 9, 5, 12, 0, 0) + ms);

async function statusOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return err.status;
    throw err;
  }
  return null;
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("edit sessions", () => {
  it("reports no one else for a single tab", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    expect(await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(0))).toEqual({
      othersActive: false,
      otherCount: 0,
    });
  });

  it("reports other live tabs of the same project", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const other = await createProject(user.id, "Other");
    await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(0));
    await touchEditSession(user.id, other.id, { sessionId: "tab-c" }, at(0));

    expect(await touchEditSession(user.id, project.id, { sessionId: "tab-b" }, at(1000))).toEqual({
      othersActive: true,
      otherCount: 1,
    });
    expect(await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(2000))).toEqual({
      othersActive: true,
      otherCount: 1,
    });
  });

  it("does not count the same tab after a reload", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(0));

    expect(await touchEditSession(user.id, project.id, { sessionId: " tab-a " }, at(1000))).toEqual(
      { othersActive: false, otherCount: 0 },
    );
    expect(await prisma.editSession.count()).toBe(1);
  });

  it("ignores tabs that stopped touching", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(0));

    expect(
      await touchEditSession(
        user.id,
        project.id,
        { sessionId: "tab-b" },
        at(EDIT_SESSION_LIVE_MS + 1),
      ),
    ).toEqual({ othersActive: false, otherCount: 0 });
    expect(await prisma.editSession.count()).toBe(2);
  });

  it("removes tabs that stayed silent too long", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(0));
    await touchEditSession(
      user.id,
      project.id,
      { sessionId: "tab-b" },
      at(EDIT_SESSION_STALE_MS + 1),
    );

    const left = await prisma.editSession.findMany({ select: { clientId: true } });
    expect(left).toEqual([{ clientId: "tab-b" }]);
  });

  it("stops reporting a tab that left", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    await touchEditSession(user.id, project.id, { sessionId: "tab-a" }, at(0));
    await touchEditSession(user.id, project.id, { sessionId: "tab-b" }, at(0));

    await leaveEditSession(user.id, project.id, { sessionId: "tab-a" });
    expect(await touchEditSession(user.id, project.id, { sessionId: "tab-b" }, at(1000))).toEqual({
      othersActive: false,
      otherCount: 0,
    });
  });

  it("requires a session id of up to 64 characters", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    for (const input of [
      {},
      { sessionId: "" },
      { sessionId: "   " },
      { sessionId: "x".repeat(65) },
    ]) {
      await expect(touchEditSession(user.id, project.id, input)).rejects.toBeInstanceOf(ZodError);
      await expect(leaveEditSession(user.id, project.id, input)).rejects.toBeInstanceOf(ZodError);
    }
  });

  it("answers 404 for other people's and deleted projects", async () => {
    const user = await createUser();
    const other = await createUser();
    const theirs = await createProject(other.id, "Theirs");
    const removed = await createProject(user.id, "Removed");
    await deleteProject(user.id, removed.id);

    for (const project of [theirs, removed]) {
      expect(await statusOf(touchEditSession(user.id, project.id, { sessionId: "tab-a" }))).toBe(
        404,
      );
      expect(await statusOf(leaveEditSession(user.id, project.id, { sessionId: "tab-a" }))).toBe(
        404,
      );
    }
    expect(await prisma.editSession.count()).toBe(0);
  });
});
