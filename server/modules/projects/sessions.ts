import "server-only";
import { z } from "zod";
import { prisma } from "@/server/db";
import { requireOwnedProject } from "./index";

export const EDIT_SESSION_LIVE_MS = 25_000;
export const EDIT_SESSION_STALE_MS = 2 * 60_000;

const sessionSchema = z.object({ sessionId: z.string().trim().min(1).max(64) });

export async function touchEditSession(
  userId: string,
  projectId: string,
  input: unknown,
  now = new Date(),
) {
  const { sessionId } = sessionSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);

  await prisma.editSession.upsert({
    where: { projectId_clientId: { projectId: project.id, clientId: sessionId } },
    create: { projectId: project.id, userId, clientId: sessionId, lastSeenAt: now },
    update: { userId, lastSeenAt: now },
  });
  await prisma.editSession.deleteMany({
    where: {
      projectId: project.id,
      lastSeenAt: { lt: new Date(now.getTime() - EDIT_SESSION_STALE_MS) },
    },
  });
  const otherCount = await prisma.editSession.count({
    where: {
      projectId: project.id,
      clientId: { not: sessionId },
      lastSeenAt: { gte: new Date(now.getTime() - EDIT_SESSION_LIVE_MS) },
    },
  });
  return { othersActive: otherCount > 0, otherCount };
}

export async function leaveEditSession(userId: string, projectId: string, input: unknown) {
  const { sessionId } = sessionSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);
  await prisma.editSession.deleteMany({ where: { projectId: project.id, clientId: sessionId } });
}
