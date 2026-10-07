import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createFolder, deleteFolder } from "@/server/modules/folders";
import { completeUpload, presignUpload } from "@/server/modules/uploads";
import { deleteObjects, headObject } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { completeProjectData, presignProjectData } from "./data";
import { createProject, deleteProject, deleteProjects } from "./index";

const written: string[] = [];

async function addFile(userId: string, projectId: string, size: number) {
  const bytes = mediaFile("mp4", size);
  const presigned = await presignUpload(userId, {
    filename: "clip.mp4",
    mimeType: "video/mp4",
    fileSize: bytes.length,
    targetType: "editor-asset",
    targetId: projectId,
  });
  written.push(presigned.r2Key);
  if (presigned.multipart) throw new Error("Expected a single upload");
  await fetch(presigned.presignedUrl, {
    method: "PUT",
    body: bytes,
    headers: { "content-type": "video/mp4" },
  });
  await completeUpload(userId, { uploadId: presigned.uploadId });
  return presigned.r2Key;
}

async function saveData(userId: string, projectId: string) {
  const { url, r2Key } = await presignProjectData(userId, projectId, { baseRevision: 0 });
  written.push(r2Key);
  const body = JSON.stringify({ schemaVersion: 1, project: { id: projectId } });
  await fetch(url, { method: "PUT", body, headers: { "content-type": "application/json" } });
  await completeProjectData(userId, projectId, { r2Key, baseRevision: 0 });
  return { key: r2Key, size: Buffer.byteLength(body) };
}

const storageUsed = async (userId: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).storageUsedBytes;

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(written);
  await prisma.$disconnect();
});

describe("deleting projects", () => {
  it("removes the project files from storage and frees the space", async () => {
    const user = await createUser();
    const project = await createProject(user.id, "Promo");
    const kept = await createProject(user.id, "Kept");
    const clip = await addFile(user.id, project.id, 1000);
    const data = await saveData(user.id, project.id);
    const keptClip = await addFile(user.id, kept.id, 300);
    expect(await storageUsed(user.id)).toBe(BigInt(1000 + data.size + 300));

    await deleteProject(user.id, project.id);

    expect(await headObject(clip)).toBeNull();
    expect(await headObject(data.key)).toBeNull();
    expect(await headObject(keptClip)).not.toBeNull();
    expect(await storageUsed(user.id)).toBe(300n);
    const row = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  it("frees the space of several projects at once and only once", async () => {
    const user = await createUser();
    const a = await createProject(user.id, "A");
    const b = await createProject(user.id, "B");
    const files = [await addFile(user.id, a.id, 400), await addFile(user.id, b.id, 600)];

    await deleteProjects(user.id, [a.id, b.id]);
    await expect(deleteProjects(user.id, [a.id])).rejects.toMatchObject({ status: 404 });

    for (const key of files) expect(await headObject(key)).toBeNull();
    expect(await storageUsed(user.id)).toBe(0n);
  });

  it("removes the files of every project in a deleted folder and its subfolders", async () => {
    const user = await createUser();
    const client = await createFolder(user.id, "Client");
    const nested = await createFolder(user.id, "Nested", client.id);
    const other = await createFolder(user.id, "Other");
    const inClient = await createProject(user.id, "In client", client.id);
    const inNested = await createProject(user.id, "In nested", nested.id);
    const inOther = await createProject(user.id, "In other", other.id);
    const removed = [
      await addFile(user.id, inClient.id, 500),
      await addFile(user.id, inNested.id, 700),
    ];
    const keptFile = await addFile(user.id, inOther.id, 200);

    await deleteFolder(user.id, client.id);

    for (const key of removed) expect(await headObject(key)).toBeNull();
    expect(await headObject(keptFile)).not.toBeNull();
    expect(await storageUsed(user.id)).toBe(200n);
  });
});
