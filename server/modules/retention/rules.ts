import { BILLING } from "@/shared/constants/plans";

const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE_STATUSES = ["TRIALING", "ACTIVE", "PAST_DUE"];

export const REMINDER_BEFORE_MS = DAY_MS;

export type FilesDeletionCause = "SUBSCRIPTION" | "FREE_ACCESS";

export type FilesDeletion = { at: Date; cause: FilesDeletionCause };

export type RetentionInput = {
  subscription: { status: string; filesDeleteAt: Date | null } | null;
  grants: { revokedAt: Date | null; endsAt: Date | null }[];
};

function grantEndOf(grant: RetentionInput["grants"][number], now: Date) {
  const ends = [grant.revokedAt, grant.endsAt && grant.endsAt <= now ? grant.endsAt : null].filter(
    (date): date is Date => date !== null,
  );
  if (ends.length === 0) return null;
  return new Date(Math.min(...ends.map((date) => date.getTime())));
}

export function filesDeletionOf(
  { subscription, grants }: RetentionInput,
  now = new Date(),
): FilesDeletion | null {
  if (subscription && LIVE_STATUSES.includes(subscription.status)) return null;

  let deletion: FilesDeletion | null = subscription?.filesDeleteAt
    ? { at: subscription.filesDeleteAt, cause: "SUBSCRIPTION" }
    : null;
  for (const grant of grants) {
    const endedAt = grantEndOf(grant, now);
    if (!endedAt) return null;
    const at = new Date(endedAt.getTime() + BILLING.filesKeptDays * DAY_MS);
    if (!deletion || at > deletion.at) deletion = { at, cause: "FREE_ACCESS" };
  }
  return deletion;
}
