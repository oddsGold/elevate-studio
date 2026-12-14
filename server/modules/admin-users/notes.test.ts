import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import { addUserNote, listUserNotes, NOTE_MAX_LENGTH } from "./notes";

const author = { id: "admin-1", email: "admin@example.com", name: "Ann" };

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("admin notes about a user", () => {
  it("saves a note with its author and lists the newest first", async () => {
    const user = await createUser();
    await addUserNote(prisma, { userId: user.id, author, text: "  Asked for a refund  " });
    const { email } = await addUserNote(prisma, {
      userId: user.id,
      author: { id: "root", email: null, name: "Superadmin" },
      text: "Called back",
    });

    expect(email).toBe(user.email);
    expect(await listUserNotes(user.id)).toEqual([
      expect.objectContaining({ text: "Called back", authorEmail: null, authorName: "Superadmin" }),
      expect.objectContaining({
        text: "Asked for a refund",
        authorId: "admin-1",
        authorEmail: "admin@example.com",
        authorName: "Ann",
      }),
    ]);
  });

  it("refuses an empty or too long note and an unknown user", async () => {
    const user = await createUser();

    await expect(
      addUserNote(prisma, { userId: user.id, author, text: "  " }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      addUserNote(prisma, { userId: user.id, author, text: "a".repeat(NOTE_MAX_LENGTH + 1) }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      addUserNote(prisma, { userId: "missing", author, text: "Hi" }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await prisma.adminUserNote.count()).toBe(0);
  });

  it("can't be changed or deleted, but goes away with the account", async () => {
    const user = await createUser();
    const { note } = await addUserNote(prisma, { userId: user.id, author, text: "First" });

    await expect(
      prisma.adminUserNote.update({ where: { id: note.id }, data: { text: "Changed" } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.adminUserNote.delete({ where: { id: note.id } })).rejects.toThrow(
      /append-only/,
    );

    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.adminUserNote.count()).toBe(0);
  });
});
