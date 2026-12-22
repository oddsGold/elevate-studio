import "server-only";
import { prisma, type Db } from "@/server/db";
import { env } from "@/server/env";
import { Prisma } from "@/server/generated/prisma/client";
import { deleteProjectFiles, markProjectsDeleted } from "@/server/modules/projects/removal";
import { isServiceAccountEmail } from "@/server/service-account";
import { sendFilesDeletedNotice, sendFilesDeletionNotice } from "./emails";
import { filesDeletionOf, REMINDER_BEFORE_MS, type FilesDeletion } from "./rules";

export { filesDeletionOf, type FilesDeletion } from "./rules";

const DELETIONS_PER_RUN = 20;

const ENDED_STATUSES = ["CANCELED", "EXPIRED"] as const;

export const EMAIL = {
  deletionNotice: "FILES_DELETION_NOTICE",
  deletionReminder: "FILES_DELETION_REMINDER",
  deleted: "FILES_DELETED",
} as const;

type Candidate = {
  id: string;
  email: string;
  emailVerified: boolean;
  subscription: { status: string; filesDeleteAt: Date | null } | null;
};

const candidateSelect = {
  id: true,
  email: true,
  emailVerified: true,
  subscription: { select: { status: true, filesDeleteAt: true } },
} as const;

async function deletionOf(db: Db, user: Candidate, now: Date) {
  const grants = user.emailVerified
    ? await db.accessGrant.findMany({
        where: { email: user.email },
        select: { revokedAt: true, endsAt: true },
      })
    : [];
  return filesDeletionOf({ subscription: user.subscription, grants }, now);
}

export async function userFilesDeletion(userId: string, now = new Date()) {
  if (!env.BILLING_ENABLED) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: candidateSelect });
  if (!user) return null;
  return deletionOf(prisma, user, now);
}

async function sendOnce(
  { userId, type, refId, now }: { userId: string; type: string; refId: string; now: Date },
  send: () => Promise<void>,
) {
  try {
    await prisma.emailLog.create({ data: { userId, type, refId, sentAt: now } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
  try {
    await send();
    return true;
  } catch (err) {
    await prisma.emailLog.deleteMany({ where: { userId, type, refId } });
    throw err;
  }
}

async function warn(user: Candidate, deletion: FilesDeletion, now: Date) {
  const reminder = deletion.at.getTime() - now.getTime() <= REMINDER_BEFORE_MS;
  return sendOnce(
    {
      userId: user.id,
      type: reminder ? EMAIL.deletionReminder : EMAIL.deletionNotice,
      refId: deletion.at.toISOString(),
      now,
    },
    () =>
      sendFilesDeletionNotice(
        user.email,
        {
          at: new Date(Math.max(deletion.at.getTime(), now.getTime() + REMINDER_BEFORE_MS)),
          cause: deletion.cause,
        },
        { reminder },
      ),
  );
}

async function warnedLongEnough(user: Candidate, deletion: FilesDeletion, now: Date) {
  const first = await prisma.emailLog.findFirst({
    where: {
      userId: user.id,
      type: { in: [EMAIL.deletionNotice, EMAIL.deletionReminder] },
      refId: deletion.at.toISOString(),
    },
    orderBy: { sentAt: "asc" },
    select: { sentAt: true },
  });
  return Boolean(first && now.getTime() - first.sentAt.getTime() >= REMINDER_BEFORE_MS);
}

async function deleteEverything(user: Candidate, now: Date) {
  const removed = await prisma.$transaction(async (tx) => {
    const fresh = await tx.user.findUnique({ where: { id: user.id }, select: candidateSelect });
    const deletion = fresh && (await deletionOf(tx, fresh, now));
    if (!deletion || deletion.at > now) return null;

    const projects = await tx.project.findMany({
      where: { ownerId: user.id, deletedAt: null },
      select: { id: true, name: true, sizeBytes: true },
      orderBy: { createdAt: "asc" },
    });
    if (projects.length === 0) return null;
    const ids = await markProjectsDeleted(tx, user.id, {
      id: { in: projects.map((project) => project.id) },
    });
    const deleted = projects.filter((project) => ids.includes(project.id));
    const bytes = deleted.reduce((sum, project) => sum + project.sizeBytes, 0n);
    await tx.storageDeletion.create({
      data: {
        userId: user.id,
        reason: "ACCESS_ENDED",
        projects: deleted.length,
        bytes,
        projectNames: deleted.map((project) => project.name || "Untitled"),
      },
    });
    return { ids, bytes, deletion };
  });
  if (!removed) return false;

  await deleteProjectFiles(user.id, removed.ids);
  await sendOnce(
    { userId: user.id, type: EMAIL.deleted, refId: removed.deletion.at.toISOString(), now },
    () =>
      sendFilesDeletedNotice(user.email, {
        cause: removed.deletion.cause,
        projects: removed.ids.length,
        bytes: removed.bytes,
      }),
  ).catch((err: unknown) => {
    console.error(`Files deleted notice not sent to user ${user.id}:`, err);
  });
  return true;
}

async function candidates() {
  const endedGrants = await prisma.accessGrant.findMany({
    where: { OR: [{ revokedAt: { not: null } }, { endsAt: { not: null } }] },
    select: { email: true },
    distinct: ["email"],
  });
  return prisma.user.findMany({
    where: {
      projects: { some: { deletedAt: null } },
      AND: [
        {
          OR: [{ subscription: null }, { subscription: { status: { in: [...ENDED_STATUSES] } } }],
        },
        {
          OR: [
            { subscription: { filesDeleteAt: { not: null } } },
            { email: { in: endedGrants.map((grant) => grant.email) } },
          ],
        },
      ],
    },
    select: candidateSelect,
    orderBy: { createdAt: "asc" },
  });
}

export async function deleteFilesOfEndedAccess(now = new Date()) {
  const result = { warned: 0, deleted: 0, failed: 0 };
  if (!env.BILLING_ENABLED) return result;

  for (const user of await candidates()) {
    if (isServiceAccountEmail(user.email)) continue;
    try {
      const deletion = await deletionOf(prisma, user, now);
      if (!deletion) continue;
      if (deletion.at > now || !(await warnedLongEnough(user, deletion, now))) {
        if (await warn(user, deletion, now)) result.warned += 1;
      } else if (result.deleted < DELETIONS_PER_RUN) {
        if (await deleteEverything(user, now)) result.deleted += 1;
      }
    } catch (err) {
      result.failed += 1;
      console.error(`Files of user ${user.id} not handled:`, err);
    }
  }
  return result;
}
