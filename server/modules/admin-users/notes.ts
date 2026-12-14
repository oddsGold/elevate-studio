import "server-only";
import { prisma, type Db } from "@/server/db";
import { badRequest, notFound } from "@/server/http/errors";

import { NOTE_MAX_LENGTH } from "./note-limits";

export { NOTE_MAX_LENGTH };
export const CARD_NOTES = 100;

export type NoteAuthor = { id: string | null; email: string | null; name: string };

export async function addUserNote(
  db: Db,
  { userId, author, text }: { userId: string; author: NoteAuthor; text: string },
) {
  const body = text.trim();
  if (!body) throw badRequest("Write the note first");
  if (body.length > NOTE_MAX_LENGTH) {
    throw badRequest(`A note must be at most ${NOTE_MAX_LENGTH} characters`);
  }
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) throw notFound("User");
  const note = await db.adminUserNote.create({
    data: {
      userId,
      authorId: author.id,
      authorEmail: author.email,
      authorName: author.name,
      text: body,
    },
  });
  return { note, email: user.email };
}

export function listUserNotes(userId: string) {
  return prisma.adminUserNote.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: CARD_NOTES,
  });
}
