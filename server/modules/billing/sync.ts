import "server-only";
import { prisma } from "@/server/db";
import type { Prisma, Subscription, SubscriptionStatus } from "@/server/generated/prisma/client";
import { BILLING } from "@/shared/constants/plans";
import { USAGE_RESET } from "./catalog";
import { otherClaims } from "./trial-claims";
import { applyResetPayment } from "./usage-reset";
import { isWhopNotFound, planOfWhopVariant, subscriptionStatusFromWhop } from "./whop";

type Tx = Prisma.TransactionClient;

const OPEN_STATUSES: SubscriptionStatus[] = ["TRIALING", "ACTIVE", "PAST_DUE"];
const DAY_MS = 24 * 60 * 60 * 1000;

export type WhopMembership = {
  id: string;
  status: string;
  variant_id: string;
  member_id: string | null;
  user_id: string | null;
  metadata: Record<string, unknown> | null;
  cancel_at_period_end: boolean;
  current_period_start: string | null;
  current_period_end: string | null;
  canceled_at: string | null;
  created_at: string;
};

export type WhopPayment = {
  id: string;
  status: string | null;
  membership_id: string | null;
  payment_method_id: string | null;
  metadata: Record<string, unknown> | null;
  refundable: boolean;
  total: { amount: string } | null;
};

export type SyncApi = {
  retrieveMembership(id: string): Promise<WhopMembership>;
  retrievePayment(id: string): Promise<WhopPayment>;
  cancelMembership(id: string): Promise<void>;
  listMembershipPayments(id: string): Promise<WhopPayment[]>;
  refundPayment(
    id: string,
    options?: { amount?: number; metadata?: Record<string, string> },
  ): Promise<void>;
  cardFingerprints(membership: WhopMembership): Promise<string[]>;
  setMembershipPeriodEnd(id: string, periodEnd: Date): Promise<void>;
};

export type SyncResult =
  | { outcome: "synced"; userId: string; subscriptionId: string }
  | { outcome: "duplicate"; userId: string; membershipId: string }
  | { outcome: "trial refused"; userId: string; membershipId: string }
  | { outcome: "ignored"; reason: string };

const WHOP_OPEN_STATUSES = ["trialing", "active", "past_due", "unresolved", "canceling"];

export function isOpenWhopStatus(status: string) {
  return WHOP_OPEN_STATUSES.includes(status);
}

export const PLAN_CHANGE = "plan_change";

const NO_PENDING_CHANGE = {
  pendingPlanId: null,
  pendingInterval: null,
  pendingFrom: null,
  pendingPaymentId: null,
  pendingAttemptAt: null,
};

const toDate = (value: string | null | undefined) => (value ? new Date(value) : null);

async function ownerOf(membership: WhopMembership) {
  const fromMetadata = membership.metadata?.elevate_user_id;
  if (typeof fromMetadata === "string" && fromMetadata) {
    const user = await prisma.user.findUnique({
      where: { id: fromMetadata },
      select: { id: true },
    });
    return user?.id ?? null;
  }
  if (!membership.member_id) return null;
  const user = await prisma.user.findUnique({
    where: { whopMemberId: membership.member_id },
    select: { id: true },
  });
  return user?.id ?? null;
}

function statusOf(membership: WhopMembership, existing: Subscription | null): SubscriptionStatus {
  if (membership.status !== "canceling") return subscriptionStatusFromWhop(membership.status);
  return existing?.providerSubscriptionId === membership.id && existing.status === "TRIALING"
    ? "TRIALING"
    : "ACTIVE";
}

async function rememberWhopIds(tx: Tx, userId: string, membership: WhopMembership) {
  const others = { id: { not: userId } };
  const data: { whopMemberId?: string; whopUserId?: string } = {};
  if (
    membership.member_id &&
    !(await tx.user.findFirst({ where: { ...others, whopMemberId: membership.member_id } }))
  ) {
    data.whopMemberId = membership.member_id;
  }
  if (
    membership.user_id &&
    !(await tx.user.findFirst({ where: { ...others, whopUserId: membership.user_id } }))
  ) {
    data.whopUserId = membership.user_id;
  }
  if (data.whopMemberId || data.whopUserId) await tx.user.update({ where: { id: userId }, data });
}

async function isPlanChange(userId: string, membership: WhopMembership, api: SyncApi) {
  if (!WHOP_OPEN_STATUSES.includes(membership.status)) return false;
  const current = await prisma.subscription.findUnique({
    where: { userId },
    select: { providerSubscriptionId: true },
  });
  if (!current || current.providerSubscriptionId === membership.id) return false;
  const payments = await api.listMembershipPayments(membership.id);
  return payments.some(
    (payment) =>
      payment.metadata?.elevate_purpose === PLAN_CHANGE &&
      payment.metadata?.elevate_user_id === userId,
  );
}

async function trialUsedElsewhere(
  userId: string,
  membership: WhopMembership,
  fingerprints: string[],
) {
  if (!WHOP_OPEN_STATUSES.includes(membership.status)) return false;
  const accepted = await prisma.subscription.findUnique({
    where: { providerSubscriptionId: membership.id },
    select: { id: true },
  });
  if (accepted) return false;

  const matches = [
    ...(membership.member_id ? [{ whopMemberId: membership.member_id }] : []),
    ...(fingerprints.length ? [{ cardFingerprint: { in: fingerprints } }] : []),
  ];
  if (!matches.length) return false;
  const claim = await prisma.trialClaim.findFirst({
    where: { AND: [otherClaims(userId), { OR: matches }], deniedAt: null },
    select: { userId: true },
  });
  return Boolean(claim);
}

async function claimTrial(
  tx: Tx,
  userId: string,
  membership: WhopMembership,
  fingerprints: string[],
) {
  const claim = await tx.trialClaim.findUnique({ where: { userId } });
  if (!claim) {
    await tx.trialClaim.create({
      data: {
        userId,
        provider: "WHOP",
        providerSubscriptionId: membership.id,
        whopMemberId: membership.member_id,
        cardFingerprint: fingerprints[0] ?? null,
      },
    });
    return;
  }
  if (claim.providerSubscriptionId !== membership.id) return;
  if (claim.whopMemberId && claim.cardFingerprint) return;
  await tx.trialClaim.update({
    where: { userId },
    data: {
      whopMemberId: claim.whopMemberId ?? membership.member_id,
      cardFingerprint: claim.cardFingerprint ?? fingerprints[0] ?? null,
    },
  });
}

export async function syncWhopMembership(
  membershipId: string,
  api: SyncApi,
  now = new Date(),
): Promise<SyncResult> {
  const membership = await api.retrieveMembership(membershipId);
  if (membership.status === "drafted") return { outcome: "ignored", reason: "drafted" };

  const offer = planOfWhopVariant(membership.variant_id);
  if (!offer) return { outcome: "ignored", reason: "unknown plan" };

  const userId = await ownerOf(membership);
  if (!userId) return { outcome: "ignored", reason: "unknown user" };

  const refused = await prisma.trialClaim.findFirst({
    where: { providerSubscriptionId: membership.id, deniedAt: { not: null } },
    select: { userId: true },
  });
  if (refused) {
    if (WHOP_OPEN_STATUSES.includes(membership.status)) await api.cancelMembership(membership.id);
    return { outcome: "ignored", reason: "trial refused" };
  }

  const changing = await isPlanChange(userId, membership, api);
  const fingerprints = offer.trial ? await api.cardFingerprints(membership) : [];
  if (offer.trial && !changing && (await trialUsedElsewhere(userId, membership, fingerprints))) {
    await prisma.trialClaim.upsert({
      where: { userId },
      create: {
        userId,
        provider: "WHOP",
        providerSubscriptionId: membership.id,
        whopMemberId: membership.member_id,
        cardFingerprint: fingerprints[0] ?? null,
        deniedAt: now,
      },
      update: {},
    });
    await api.cancelMembership(membership.id);
    return { outcome: "trial refused", userId, membershipId: membership.id };
  }

  let replaced = null as Subscription | null;

  const result = await prisma.$transaction(async (tx): Promise<SyncResult> => {
    await tx.$queryRaw`SELECT "id" FROM "user" WHERE "id" = ${userId} FOR UPDATE`;
    const existing = await tx.subscription.findUnique({ where: { userId } });
    const replacing = changing && existing && existing.providerSubscriptionId !== membership.id;
    const same = existing?.providerSubscriptionId === membership.id ? existing : null;
    const changeAhead =
      Boolean(same?.pendingPlanId) && !WHOP_OPEN_STATUSES.includes(membership.status);
    const status = changeAhead
      ? same?.status === "PAST_DUE"
        ? "PAST_DUE"
        : "ACTIVE"
      : statusOf(membership, existing);
    const open = OPEN_STATUSES.includes(status);

    if (existing && existing.providerSubscriptionId !== membership.id && !replacing) {
      if (OPEN_STATUSES.includes(existing.status)) {
        return open
          ? { outcome: "duplicate", userId, membershipId: membership.id }
          : { outcome: "ignored", reason: "another subscription is open" };
      }
      if (!open) return { outcome: "ignored", reason: "an older subscription ended" };
    }

    const trialGoesOn =
      replacing && status === "TRIALING" && existing.status === "TRIALING" ? existing : null;
    const periodStart =
      toDate(membership.current_period_start) ?? toDate(membership.created_at) ?? now;
    const periodEnd = trialGoesOn?.trialEnd ?? toDate(membership.current_period_end) ?? periodStart;
    const endedAt = open ? null : (same?.endedAt ?? toDate(membership.canceled_at) ?? now);
    const trialOver = Boolean(same?.trialEnd && periodStart >= same.trialEnd);
    const inTrial = status === "TRIALING" && !trialOver;

    const data = {
      provider: "WHOP" as const,
      providerSubscriptionId: membership.id,
      planId: offer.planId,
      interval: offer.interval,
      status,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: membership.cancel_at_period_end || membership.status === "canceling",
      trialStart: inTrial
        ? (same?.trialStart ?? trialGoesOn?.trialStart ?? periodStart)
        : (same?.trialStart ?? null),
      trialEnd: inTrial ? periodEnd : (same?.trialEnd ?? null),
      pastDueSince: status === "PAST_DUE" ? (same?.pastDueSince ?? now) : null,
      endedAt,
      filesDeleteAt: endedAt ? new Date(endedAt.getTime() + BILLING.filesKeptDays * DAY_MS) : null,
    };

    const subscription = existing
      ? await tx.subscription.update({
          where: { userId },
          data: same
            ? data
            : replacing
              ? { ...data, ...NO_PENDING_CHANGE }
              : { ...data, weekAnchorAt: periodStart, ...NO_PENDING_CHANGE },
        })
      : await tx.subscription.create({ data: { ...data, userId, weekAnchorAt: periodStart } });
    if (replacing) replaced = existing;

    if (offer.trial) await claimTrial(tx, userId, membership, fingerprints);
    await rememberWhopIds(tx, userId, membership);

    return { outcome: "synced", userId, subscriptionId: subscription.id };
  });

  if (result.outcome === "duplicate") await undoDuplicate(membership.id, api);
  if (replaced) await finishReplacement(replaced, membership, api);
  return result;
}

async function finishReplacement(old: Subscription, membership: WhopMembership, api: SyncApi) {
  await api.cancelMembership(old.providerSubscriptionId);
  const trialEnd = old.status === "TRIALING" ? old.trialEnd : null;
  const periodEnd = toDate(membership.current_period_end);
  if (membership.status === "trialing" && trialEnd && periodEnd?.getTime() !== trialEnd.getTime()) {
    await api.setMembershipPeriodEnd(membership.id, trialEnd);
  }
}

async function undoDuplicate(membershipId: string, api: SyncApi) {
  await api.cancelMembership(membershipId);
  for (const payment of await api.listMembershipPayments(membershipId)) {
    if (payment.status === "paid" && payment.refundable && Number(payment.total?.amount ?? 0) > 0) {
      await api.refundPayment(payment.id);
    }
  }
}

export async function syncWhopPayment(paymentId: string, api: SyncApi, now = new Date()) {
  const payment = await api.retrievePayment(paymentId);
  if (payment.metadata?.elevate_purpose === USAGE_RESET) {
    return applyResetPayment(payment, api, now);
  }
  if (!payment.membership_id) return { outcome: "ignored", reason: "no membership" } as const;

  let result: SyncResult;
  try {
    result = await syncWhopMembership(payment.membership_id, api, now);
  } catch (err) {
    if (payment.status !== "paid" && isWhopNotFound(err)) {
      return { outcome: "ignored", reason: "no membership" } as const;
    }
    throw err;
  }
  if (result.outcome === "synced" && payment.status === "paid" && payment.payment_method_id) {
    await prisma.user.update({
      where: { id: result.userId },
      data: { whopPaymentMethodId: payment.payment_method_id },
    });
  }
  return result;
}
