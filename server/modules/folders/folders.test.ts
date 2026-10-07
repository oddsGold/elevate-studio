import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import {
  createProject,
  deleteProjects,
  listProjects,
  moveProjects,
  moveProjectsToNewFolder,
} from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { createFolder, deleteFolder, listFolders, renameFolder, requireOwnedFolder } from "./index";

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

describe("folders", () => {
  it("creates nested folders with a default name", async () => {
    const user = await createUser();
    const client = await createFolder(user.id, " Client work ");
    const untitled = await createFolder(user.id, "", client.id);
    expect(client.name).toBe("Client work");
    expect(untitled).toMatchObject({ name: "Untitled folder", parentId: client.id });
  });

  it("counts only projects directly inside a folder and skips deleted ones", async () => {
    const user = await createUser();
    const client = await createFolder(user.id, "Client work");
    const northwind = await createFolder(user.id, "Northwind", client.id);
    await createProject(user.id, "A", client.id);
    await createProject(user.id, "B", northwind.id);
    const removed = await createProject(user.id, "C", northwind.id);
    await createProject(user.id, "Loose");
    await deleteProjects(user.id, [removed.id]);

    const counts = Object.fromEntries(
      (await listFolders(user.id)).map((f) => [f.name, f.projectCount]),
    );
    expect(counts).toEqual({ "Client work": 1, Northwind: 1 });
    expect((await listProjects(user.id, northwind.id)).map((p) => p.name)).toEqual(["B"]);
  });

  it("deletes subfolders and every project inside them", async () => {
    const user = await createUser();
    const client = await createFolder(user.id, "Client work");
    const northwind = await createFolder(user.id, "Northwind", client.id);
    const teaser = await createFolder(user.id, "Teaser", northwind.id);
    const other = await createFolder(user.id, "Other");
    const inside = await Promise.all([
      createProject(user.id, "In client", client.id),
      createProject(user.id, "In northwind", northwind.id),
      createProject(user.id, "In teaser", teaser.id),
    ]);
    const kept = await Promise.all([
      createProject(user.id, "In other", other.id),
      createProject(user.id, "Loose"),
    ]);

    await deleteFolder(user.id, client.id);

    expect((await listFolders(user.id)).map((f) => f.name)).toEqual(["Other"]);
    const rows = await prisma.project.findMany({ where: { ownerId: user.id } });
    const deleted = rows.filter((row) => row.deletedAt).map((row) => row.id);
    expect(deleted.sort()).toEqual(inside.map((p) => p.id).sort());
    expect((await listProjects(user.id)).map((p) => p.id).sort()).toEqual(
      kept.map((p) => p.id).sort(),
    );
  });

  it("allows at most three levels of folders", async () => {
    const user = await createUser();
    const first = await createFolder(user.id, "1");
    const second = await createFolder(user.id, "2", first.id);
    const third = await createFolder(user.id, "3", second.id);

    expect(await statusOf(createFolder(user.id, "4", third.id))).toBe(400);
    expect(await statusOf(createFolder(user.id, "2b", first.id))).toBeNull();
    expect(await prisma.folder.count({ where: { parentId: third.id } })).toBe(0);
  });

  it("sums the media size of projects directly in a folder", async () => {
    const user = await createUser();
    const folder = await createFolder(user.id, "Media");
    const a = await createProject(user.id, "A", folder.id);
    await createProject(user.id, "B", folder.id);
    await prisma.project.update({ where: { id: a.id }, data: { sizeBytes: 5_000_000n } });

    expect(await listFolders(user.id)).toMatchObject([{ projectCount: 2, sizeBytes: 5_000_000 }]);
  });

  it("keeps other people's folders out of reach", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const theirs = await createFolder(other.id, "Theirs");
    const mine = await createProject(me.id, "Mine");

    expect(await statusOf(requireOwnedFolder(me.id, theirs.id))).toBe(404);
    expect(await statusOf(renameFolder(me.id, theirs.id, "Hacked"))).toBe(404);
    expect(await statusOf(deleteFolder(me.id, theirs.id))).toBe(404);
    expect(await statusOf(createFolder(me.id, "Inside", theirs.id))).toBe(404);
    expect(await statusOf(createProject(me.id, "Inside", theirs.id))).toBe(404);
    expect(await statusOf(moveProjects(me.id, [mine.id], theirs.id))).toBe(404);
  });
});

describe("bulk project actions", () => {
  it("moves projects into a folder and back out", async () => {
    const user = await createUser();
    const folder = await createFolder(user.id, "Social");
    const [a, b] = await Promise.all([createProject(user.id, "A"), createProject(user.id, "B")]);

    await moveProjects(user.id, [a.id, b.id], folder.id);
    expect((await listProjects(user.id, folder.id)).length).toBe(2);

    await moveProjects(user.id, [a.id], null);
    expect((await listProjects(user.id, folder.id)).map((p) => p.name)).toEqual(["B"]);
  });

  it("moves nothing if any project is not the user's", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const folder = await createFolder(me.id, "Mine");
    const mine = await createProject(me.id, "Mine");
    const theirs = await createProject(other.id, "Theirs");

    expect(await statusOf(moveProjects(me.id, [mine.id, theirs.id], folder.id))).toBe(404);
    expect(await statusOf(deleteProjects(me.id, [mine.id, theirs.id]))).toBe(404);
    const rows = await prisma.project.findMany({ where: { id: { in: [mine.id, theirs.id] } } });
    expect(rows.every((row) => row.folderId === null && row.deletedAt === null)).toBe(true);
  });

  it("creates a folder from the selection in one step", async () => {
    const user = await createUser();
    const [a, b] = await Promise.all([createProject(user.id, "A"), createProject(user.id, "B")]);

    const folder = await moveProjectsToNewFolder(user.id, [a.id, b.id], "");

    expect(folder).toMatchObject({ name: "Untitled folder", parentId: null });
    expect((await listProjects(user.id, folder.id)).length).toBe(2);
  });

  it("deletes several projects at once", async () => {
    const user = await createUser();
    const [a, b, c] = await Promise.all(
      ["A", "B", "C"].map((name) => createProject(user.id, name)),
    );
    await deleteProjects(user.id, [a.id, b.id]);
    expect((await listProjects(user.id)).map((p) => p.id)).toEqual([c.id]);
  });
});
