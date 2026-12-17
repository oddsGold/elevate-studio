import type { Prisma } from "@/server/generated/prisma/client";

export function otherClaims(userId: string): Prisma.TrialClaimWhereInput {
  return { OR: [{ userId: null }, { userId: { not: userId } }] };
}
