import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import type { SubscriptionStatus } from "@/server/generated/prisma/client";
import { PLANS } from "@/shared/constants/plans";
import { createUser, resetDatabase } from "@/test/db";
import { exportUsers, listUsers, parseUserQuery, userQueryParams, usersCsv } from ".";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-10T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const options = { now: NOW, billingEnabled: true };

function subscribe(userId: string, status: SubscriptionStatus, planId = "PRO") {
  return prisma.subscription.create({
    data: {
      userId,
      providerSubscriptionId: `mem_${userId}`,
      planId,
      interval: "MONTH",
      status,
      currentPeriodStart: daysAgo(5),
      currentPeriodEnd: daysAgo(-25),
      weekAnchorAt: daysAgo(5),
    },
  });
}

function week(userId: string, usedMicroUsd: bigint, budgetMicroUsd = 1_000_000n) {
  return prisma.usagePeriod.create({
    data: {
      userId,
      startsAt: daysAgo(2),
      endsAt: daysAgo(-5),
      planId: "PRO",
      budgetMicroUsd,
      containerReserveMicroUsd: 0n,
      usedMicroUsd,
    },
  });
}

function grant(email: string, planId = "MAX", unlimited = false) {
  return prisma.accessGrant.create({
    data: { email, planId, unlimited, startsAt: daysAgo(1) },
  });
}

async function emails(query: Parameters<typeof listUsers>[0], billingEnabled = true) {
  const { users } = await listUsers(query, { now: NOW, billingEnabled });
  return users.map((user) => user.email).sort();
}

beforeEach(resetDatabase);

afterAll(() => prisma.$disconnect());

describe("listUsers", () => {
  it("shows the plan, status, weekly usage and storage of each user", async () => {
    const paying = await createUser({ email: "paying@example.com", storageUsedBytes: 5n });
    await subscribe(paying.id, "ACTIVE");
    await week(paying.id, 250_000n);
    const granted = await createUser({ email: "granted@example.com" });
    await subscribe(granted.id, "CANCELED", "PLUS");
    await grant("granted@example.com", "MAX");
    const unlimited = await createUser({ email: "unlimited@example.com" });
    await grant("unlimited@example.com", "MAX", true);
    await week(unlimited.id, 999_999n);
    await createUser({ email: "nobody@example.com" });

    const { users, total } = await listUsers({}, options);
    const byEmail = new Map(users.map((user) => [user.email, user]));

    expect(total).toBe(4);
    expect(byEmail.get("paying@example.com")).toMatchObject({
      planId: "PRO",
      interval: "MONTH",
      status: "ACTIVE",
      usageShare: 0.25,
      storageUsedBytes: 5n,
      storageQuotaBytes: BigInt(PLANS.PRO.storageBytes),
    });
    expect(byEmail.get("granted@example.com")).toMatchObject({
      planId: "MAX",
      interval: null,
      status: "FREE_ACCESS",
      unlimited: false,
    });
    expect(byEmail.get("unlimited@example.com")).toMatchObject({
      status: "FREE_ACCESS",
      unlimited: true,
      usageShare: null,
      storageQuotaBytes: null,
    });
    expect(byEmail.get("nobody@example.com")).toMatchObject({
      planId: null,
      status: "NONE",
      usageShare: null,
      storageQuotaBytes: null,
    });
  });

  it("ignores free access that is revoked, over or for an unverified email", async () => {
    await createUser({ email: "revoked@example.com" });
    await prisma.accessGrant.create({
      data: {
        email: "revoked@example.com",
        planId: "MAX",
        startsAt: daysAgo(3),
        revokedAt: daysAgo(1),
      },
    });
    await createUser({ email: "over@example.com" });
    await prisma.accessGrant.create({
      data: { email: "over@example.com", planId: "MAX", startsAt: daysAgo(3), endsAt: daysAgo(1) },
    });
    const unverified = await createUser({ email: "unverified@example.com" });
    await prisma.user.update({ where: { id: unverified.id }, data: { emailVerified: false } });
    await grant("unverified@example.com");

    const { users } = await listUsers({}, options);

    expect(users.map((user) => user.status)).toEqual(["NONE", "NONE", "NONE"]);
  });

  it("gives everyone Max when billing is off", async () => {
    const user = await createUser({ email: "a@example.com" });
    await subscribe(user.id, "ACTIVE", "PLUS");

    const { users } = await listUsers({}, { now: NOW, billingEnabled: false });

    expect(users[0]).toMatchObject({
      planId: "MAX",
      interval: null,
      storageQuotaBytes: BigInt(PLANS.MAX.storageBytes),
    });
  });

  it("takes the last activity from activity days, sessions and opened projects", async () => {
    const user = await createUser({ email: "seen@example.com" });
    await prisma.userActivityDay.create({ data: { userId: user.id, day: daysAgo(4) } });
    await prisma.session.create({
      data: {
        id: "s1",
        token: "t1",
        userId: user.id,
        expiresAt: daysAgo(-30),
        updatedAt: daysAgo(2),
      },
    });
    await createUser({ email: "never@example.com" });

    const { users } = await listUsers({ sort: "-active" }, options);

    expect(users.map((row) => [row.email, row.lastActiveAt])).toEqual([
      ["seen@example.com", daysAgo(2)],
      ["never@example.com", null],
    ]);
  });

  it("finds people by part of the email or name and by exact ids", async () => {
    const anna = await createUser({ email: "anna@studio.com" });
    await prisma.user.update({
      where: { id: anna.id },
      data: { name: "Anna Lee", whopUserId: "user_1", whopMemberId: "mber_1" },
    });
    await createUser({ email: "bob@example.com" });
    await createUser({ email: "100%real@example.com" });

    expect(await emails({ q: "STUDIO" })).toEqual(["anna@studio.com"]);
    expect(await emails({ q: "lee" })).toEqual(["anna@studio.com"]);
    expect(await emails({ q: anna.id })).toEqual(["anna@studio.com"]);
    expect(await emails({ q: "user_1" })).toEqual(["anna@studio.com"]);
    expect(await emails({ q: "mber_1" })).toEqual(["anna@studio.com"]);
    expect(await emails({ q: "%" })).toEqual(["100%real@example.com"]);
    expect(await emails({ q: "mber_" })).toEqual([]);
  });

  it("filters by plan, status and sign-up date", async () => {
    const plus = await createUser({ email: "plus@example.com" });
    await subscribe(plus.id, "TRIALING", "PLUS");
    const pro = await createUser({ email: "pro@example.com" });
    await subscribe(pro.id, "PAST_DUE", "PRO");
    await createUser({ email: "free@example.com" });
    await grant("free@example.com", "PRO");
    const none = await createUser({ email: "none@example.com" });
    await prisma.user.update({ where: { id: none.id }, data: { createdAt: daysAgo(40) } });

    expect(await emails({ plans: ["PRO"] })).toEqual(["free@example.com", "pro@example.com"]);
    expect(await emails({ plans: ["PLUS", "NONE"] })).toEqual([
      "none@example.com",
      "plus@example.com",
    ]);
    expect(await emails({ statuses: ["TRIALING", "FREE_ACCESS"] })).toEqual([
      "free@example.com",
      "plus@example.com",
    ]);
    expect(await emails({ statuses: ["PAST_DUE"] })).toEqual(["pro@example.com"]);
    expect(await emails({ statuses: ["NONE"] })).toEqual(["none@example.com"]);
    expect(await emails({ to: "2026-11-01" })).toEqual(["none@example.com"]);
    expect(await emails({ from: "2026-11-01" })).toHaveLength(3);
  });

  it("finds people near the weekly limit and over their storage", async () => {
    const near = await createUser({ email: "near@example.com" });
    await subscribe(near.id, "ACTIVE");
    await week(near.id, 900_000n);
    const far = await createUser({ email: "far@example.com" });
    await subscribe(far.id, "ACTIVE");
    await week(far.id, 899_999n);
    await createUser({
      email: "full@example.com",
      storageUsedBytes: BigInt(PLANS.PLUS.storageBytes) + 1n,
    });
    await grant("full@example.com", "PLUS");
    await createUser({ email: "nofiles@example.com", storageUsedBytes: 10n });

    expect(await emails({ nearLimit: true })).toEqual(["near@example.com"]);
    expect(await emails({ overStorage: true })).toEqual(["full@example.com"]);
  });

  it("finds blocked people while the block lasts", async () => {
    const blocked = await createUser({ email: "blocked@example.com" });
    const ended = await createUser({ email: "ended@example.com" });
    await createUser({ email: "free@example.com" });
    await prisma.user.update({ where: { id: blocked.id }, data: { blockedAt: daysAgo(2) } });
    await prisma.user.update({
      where: { id: ended.id },
      data: { blockedAt: daysAgo(5), blockedUntil: daysAgo(1) },
    });

    expect(await emails({ blocked: true })).toEqual(["blocked@example.com"]);
    const { users } = await listUsers({}, options);
    expect(users.filter((user) => user.blocked).map((user) => user.email)).toEqual([
      "blocked@example.com",
    ]);
  });

  it("sorts and pages the list", async () => {
    for (const [index, bytes] of [3n, 1n, 2n].entries()) {
      await createUser({ email: `u${index}@example.com`, storageUsedBytes: bytes });
    }

    const first = await listUsers({ sort: "-storage", pageSize: 2, page: 1 }, options);
    const last = await listUsers({ sort: "-storage", pageSize: 2, page: 9 }, options);

    expect(first.users.map((user) => user.email)).toEqual(["u0@example.com", "u2@example.com"]);
    expect(first).toMatchObject({ total: 3, pages: 2, page: 1 });
    expect(last.page).toBe(2);
    expect(last.users.map((user) => user.email)).toEqual(["u1@example.com"]);
  });
});

describe("parseUserQuery", () => {
  it("keeps only known values", () => {
    expect(
      parseUserQuery({
        q: " anna ",
        plan: "PRO,GOLD",
        status: ["TRIALING", "nope"],
        from: "2026-02-30x",
        near: "1",
        sort: "-hacked",
        limit: "7",
        page: "-2",
      }),
    ).toEqual({
      q: "anna",
      plans: ["PRO"],
      statuses: ["TRIALING"],
      from: undefined,
      to: undefined,
      nearLimit: true,
      overStorage: undefined,
      blocked: undefined,
      sort: "-created",
      pageSize: 50,
      page: 1,
    });
  });

  it("round-trips through the address", () => {
    const query = parseUserQuery({
      q: "x",
      plan: "PLUS,NONE",
      over: "1",
      blocked: "1",
      sort: "storage",
      page: "3",
    });

    expect(parseUserQuery(Object.fromEntries(userQueryParams(query)))).toEqual(query);
    expect(userQueryParams(parseUserQuery({})).toString()).toBe("");
  });
});

describe("usersCsv", () => {
  it("exports every matching row and neutralises formulas", async () => {
    const user = await createUser({ email: "a@example.com" });
    await prisma.user.update({ where: { id: user.id }, data: { name: '=HYPERLINK("x"), "y"' } });
    await createUser({ email: "b@example.com" });

    const rows = await exportUsers({ q: "a@" }, options);
    const csv = usersCsv(rows);
    const lines = csv.replace(/^﻿/, "").trimEnd().split("\r\n");

    expect(rows).toHaveLength(1);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^ID,Email,Name,/);
    expect(lines[1]).toContain(`"'=HYPERLINK(""x""), ""y"""`);
    expect(csv.startsWith("﻿")).toBe(true);
  });
});
