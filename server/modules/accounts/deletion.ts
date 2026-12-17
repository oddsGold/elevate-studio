import "server-only";
import { prisma, type Db } from "@/server/db";
import { ApiError, conflict, notFound } from "@/server/http/errors";
import { cancelSubscriptionNow, manageApi, type ManageApi } from "@/server/modules/billing/manage";
import { isOpenWhopStatus, syncWhopMembership } from "@/server/modules/billing/sync";
import { revokeEmailAccess } from "@/server/modules/grants";
import { CLAIM_LINK_TTL_SECONDS } from "@/server/modules/processing/claim";
import { keepProcessingCost } from "@/server/modules/stats";
import { isServiceAccountEmail } from "@/server/service-account";
import { abortMultipartUpload, deletePrefix } from "@/server/storage";
import { userPrefix } from "@/server/storage/keys";

const OPEN_STATUSES = ["TRIALING", "ACTIVE", "PAST_DUE"] as const;

export const DELETION_BLOCK_REASON = "The account is being deleted";
export const PURGE_AGAIN_AFTER_MS = (CLAIM_LINK_TTL_SECONDS + 10 * 60) * 1000;
const PURGE_BATCH = 20;

export type DeleteAccountResult = {
  user: { id: string; email: string };
  files: number;
  bytes: bigint;
  cancelledMembership: string | null;
  grantsRevoked: number;
  processingMicroUsd: number;
};

async function abortUploads(userId: string) {
  const uploads = await prisma.upload.findMany({
    where: { userId, status: "PENDING", r2UploadId: { not: null } },
    select: { r2Key: true, r2UploadId: true },
  });
  for (const upload of uploads) {
    await abortMultipartUpload(upload.r2Key, upload.r2UploadId!).catch((err: unknown) => {
      console.error("Multipart upload not aborted:", err);
    });
  }
}

async function cancelLiveSubscription(
  userId: string,
  membershipId: string,
  api: ManageApi,
  now: Date,
) {
  try {
    await cancelSubscriptionNow(userId, api, now);
    return membershipId;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const membership = await api.retrieveMembership(membershipId).catch(() => null);
    if (!membership || isOpenWhopStatus(membership.status)) throw err;
    await syncWhopMembership(membershipId, api, now).catch((syncError: unknown) => {
      console.error("Whop membership not synced before deleting the account:", syncError);
    });
    return null;
  }
}

async function schedulePurge(prefix: string, now: Date) {
  const runAfter = new Date(now.getTime() + PURGE_AGAIN_AFTER_MS);
  await prisma.storagePurge.upsert({
    where: { prefix },
    create: { prefix, runAfter },
    update: { runAfter },
  });
}

export async function deleteAccount(
  db: Db,
  { userId, byUserId }: { userId: string; byUserId: string | null },
  api?: ManageApi,
  now = new Date(),
): Promise<DeleteAccountResult> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      role: true,
      storageUsedBytes: true,
      subscription: { select: { status: true, providerSubscriptionId: true } },
    },
  });
  if (!user) throw notFound("User");
  if (user.role === "ADMIN") {
    throw conflict("Remove this person from the admins first", { code: "IS_ADMIN" });
  }
  if (isServiceAccountEmail(user.email)) {
    throw conflict("The service account can't be deleted", { code: "SERVICE_ACCOUNT" });
  }

  let cancelledMembership: string | null = null;
  const subscription = user.subscription;
  if (subscription && OPEN_STATUSES.some((status) => status === subscription.status)) {
    cancelledMembership = await cancelLiveSubscription(
      userId,
      subscription.providerSubscriptionId,
      api ?? manageApi(),
      now,
    );
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      blockedAt: now,
      blockedUntil: null,
      blockReason: DELETION_BLOCK_REASON,
      blockedById: byUserId,
    },
  });
  await prisma.session.deleteMany({ where: { userId } });
  await abortUploads(userId);

  const prefix = userPrefix(userId);
  await schedulePurge(prefix, now);
  const files = await deletePrefix(prefix);

  const processingMicroUsd = await keepProcessingCost(db, userId, now);
  const grantsRevoked = await revokeEmailAccess(db, user.email, { byUserId }, now);
  await db.user.delete({ where: { id: userId } });

  return {
    user: { id: user.id, email: user.email },
    files,
    bytes: user.storageUsedBytes,
    cancelledMembership,
    grantsRevoked,
    processingMicroUsd,
  };
}

export async function purgeDeletedStorage(now = new Date()) {
  const due = await prisma.storagePurge.findMany({
    where: { runAfter: { lte: now } },
    orderBy: { runAfter: "asc" },
    take: PURGE_BATCH,
  });
  let files = 0;
  let failed = 0;
  for (const { prefix } of due) {
    try {
      files += await deletePrefix(prefix);
      await prisma.storagePurge.delete({ where: { prefix } });
    } catch (err) {
      failed += 1;
      console.error(`Storage under ${prefix} not purged:`, err);
    }
  }
  return { prefixes: due.length - failed, failed, files };
}
