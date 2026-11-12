import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createUser, resetDatabase } from "@/test/db";
import { GET } from "./route";

const auth = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/server/auth", () => ({
  auth: {
    api: {
      getSession: async () => (auth.userId ? { user: { id: auth.userId }, session: {} } : null),
    },
  },
}));

const call = () =>
  GET(new NextRequest("http://localhost/api/editor/usage"), { params: Promise.resolve({}) });

beforeEach(async () => {
  auth.userId = null;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/editor/usage", () => {
  it("needs a signed-in user", async () => {
    const res = await call();

    expect(res.status).toBe(401);
  });

  it("gives the editor the week's shares, what is allowed and when it resets", async () => {
    const user = await createUser();
    auth.userId = user.id;

    const res = await call();

    expect(res.status).toBe(200);
    const { usage } = await res.json();
    expect(Object.keys(usage).sort()).toEqual([
      "billingEnabled",
      "canCreate",
      "canProcess",
      "canUseAi",
      "heldShare",
      "resetsAt",
      "status",
      "usedShare",
    ]);
    expect(usage).toMatchObject({ usedShare: 0, heldShare: 0 });
    expect(new Date(usage.resetsAt).getTime()).toBeGreaterThan(Date.now());
  });
});
