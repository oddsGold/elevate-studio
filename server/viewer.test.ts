import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { actingUserId, ownUserId, projectsByActingUser, type Viewer } from "./viewer";

const viewer = (userId: string, serviceAccount = false): Viewer => ({
  userId,
  email: "",
  name: "",
  image: null,
  role: "USER",
  serviceAccount,
  expiresAt: new Date(),
});

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("viewer", () => {
  it("acts as the project's owner only for the service account", async () => {
    const owner = await createUser();
    const project = await createProject(owner.id, "Promo");

    expect(await actingUserId(viewer("someone"), project.id)).toBe("someone");
    expect(await actingUserId(viewer("root", true), project.id)).toBe(owner.id);
    await expect(actingUserId(viewer("root", true), "missing")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("groups the service account's projects by owner", async () => {
    const [first, second] = [await createUser(), await createUser()];
    const a = await createProject(first.id, "A");
    const b = await createProject(second.id, "B");
    const c = await createProject(first.id, "C");

    const groups = await projectsByActingUser(viewer("root", true), [a.id, b.id, c.id, a.id]);
    expect(Object.fromEntries(groups)).toEqual({
      [first.id]: expect.arrayContaining([a.id, c.id]),
      [second.id]: [b.id],
    });
    await expect(
      projectsByActingUser(viewer("root", true), [a.id, "missing"]),
    ).rejects.toMatchObject({ status: 404 });
    expect(Object.fromEntries(await projectsByActingUser(viewer(first.id), [a.id]))).toEqual({
      [first.id]: [a.id],
    });
  });

  it("keeps the service account out of things that need an own account", () => {
    expect(ownUserId(viewer("someone"))).toBe("someone");
    expect(() => ownUserId(viewer("root", true))).toThrow("Forbidden");
  });
});
