import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

async function createPeriod(userId: string) {
  const startsAt = new Date("2026-11-02T10:00:00Z");
  return prisma.usagePeriod.create({
    data: {
      userId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + WEEK_MS),
      planId: "PLUS",
      budgetMicroUsd: 3_890_000n,
      containerReserveMicroUsd: 38_900n,
    },
  });
}

function createHold(userId: string, periodId: string, amountMicroUsd = 1_000n) {
  return prisma.usageHold.create({
    data: {
      userId,
      periodId,
      kind: "PROXY",
      amountMicroUsd,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
}

function createEntry(userId: string, periodId: string, holdId?: string) {
  return prisma.usageEntry.create({
    data: {
      userId,
      periodId,
      holdId,
      type: "DEBIT",
      kind: "PROXY",
      amountMicroUsd: 900n,
      costMicroUsd: 720n,
      usedAfterMicroUsd: 900n,
      units: { seconds: 12 },
    },
  });
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("usage ledger tables", () => {
  it("keeps holds and entries of a week", async () => {
    const user = await createUser();
    const period = await createPeriod(user.id);
    const hold = await createHold(user.id, period.id);
    const entry = await createEntry(user.id, period.id, hold.id);

    expect(hold.status).toBe("RESERVED");
    expect(entry.units).toEqual({ seconds: 12 });
    const saved = await prisma.usagePeriod.findUniqueOrThrow({
      where: { id: period.id },
      include: { holds: { include: { entry: true } }, entries: true },
    });
    expect(saved.holds[0].entry?.id).toBe(entry.id);
    expect(saved.entries.map(({ id }) => id)).toEqual([entry.id]);
  });

  it("does not let entries be changed or deleted", async () => {
    const user = await createUser();
    const period = await createPeriod(user.id);
    const entry = await createEntry(user.id, period.id);

    await expect(
      prisma.usageEntry.update({ where: { id: entry.id }, data: { amountMicroUsd: 1n } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.usageEntry.delete({ where: { id: entry.id } })).rejects.toThrow(
      /append-only/,
    );
    await expect(prisma.usageEntry.deleteMany({ where: { userId: user.id } })).rejects.toThrow(
      /append-only/,
    );
    expect(await prisma.usageEntry.findUniqueOrThrow({ where: { id: entry.id } })).toEqual(entry);
  });

  it("removes the whole ledger together with the user", async () => {
    const user = await createUser();
    const period = await createPeriod(user.id);
    const hold = await createHold(user.id, period.id);
    await createEntry(user.id, period.id, hold.id);
    await createEntry(user.id, period.id);

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.usagePeriod.count()).toBe(0);
    expect(await prisma.usageHold.count()).toBe(0);
    expect(await prisma.usageEntry.count()).toBe(0);
  });

  it("settles a hold at most once", async () => {
    const user = await createUser();
    const period = await createPeriod(user.id);
    const hold = await createHold(user.id, period.id);
    await createEntry(user.id, period.id, hold.id);

    await expect(createEntry(user.id, period.id, hold.id)).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("rejects negative amounts and debits without a kind or a cost", async () => {
    const user = await createUser();
    const period = await createPeriod(user.id);
    const base = { userId: user.id, periodId: period.id, usedAfterMicroUsd: 0n };

    await expect(createHold(user.id, period.id, -1n)).rejects.toThrow(/usage_hold_amount_check/);
    await expect(
      prisma.usageEntry.create({
        data: { ...base, type: "DEBIT", amountMicroUsd: 10n, costMicroUsd: 3n },
      }),
    ).rejects.toThrow(/usage_entry_debit_check/);
    await expect(
      prisma.usageEntry.create({
        data: { ...base, type: "DEBIT", kind: "CHAT", amountMicroUsd: -10n, costMicroUsd: 3n },
      }),
    ).rejects.toThrow(/usage_entry_debit_check/);
    await expect(
      prisma.usageEntry.create({
        data: { ...base, type: "DEBIT", kind: "CHAT", amountMicroUsd: 10n },
      }),
    ).rejects.toThrow(/usage_entry_debit_check/);
    await expect(
      prisma.usageEntry.create({
        data: { ...base, type: "DEBIT", kind: "CHAT", amountMicroUsd: 10n, costMicroUsd: -3n },
      }),
    ).rejects.toThrow(/usage_entry_debit_check/);
    await expect(
      prisma.usageEntry.create({
        data: { ...base, type: "ADJUSTMENT", amountMicroUsd: -10n, usedAfterMicroUsd: -1n },
      }),
    ).rejects.toThrow(/usage_entry_used_after_check/);

    const refund = await prisma.usageEntry.create({
      data: { ...base, type: "ADJUSTMENT", amountMicroUsd: -10n, units: { reason: "refund" } },
    });
    expect(refund.amountMicroUsd).toBe(-10n);
  });
});
