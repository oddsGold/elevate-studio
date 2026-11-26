import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { resetDatabase } from "@/test/db";
import type { SyncApi } from "./sync";
import { handleWhopEvent, receiveWhopWebhook } from "./webhooks";

const SECRET = "ws_test_secret";

function signed(body: unknown, id = "msg_1", secret = SECRET) {
  const raw = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac("sha256", secret)
    .update(`${id}.${timestamp}.${raw}`)
    .digest("base64");
  return {
    raw,
    headers: {
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
  };
}

function fakeApi() {
  return {
    retrieveMembership: vi.fn(async (id: string) => ({
      id,
      status: "drafted",
      variant_id: "plan_x",
      member_id: null,
      user_id: null,
      metadata: null,
      cancel_at_period_end: false,
      current_period_start: null,
      current_period_end: null,
      canceled_at: null,
      created_at: new Date().toISOString(),
    })),
    retrievePayment: vi.fn(async (id: string) => ({
      id,
      status: "paid",
      membership_id: "mem_from_payment",
      payment_method_id: null,
      metadata: null,
      refundable: false,
      total: null,
    })),
    cancelMembership: vi.fn(async () => {}),
    listMembershipPayments: vi.fn(async () => []),
    refundPayment: vi.fn(async () => {}),
    cardFingerprints: vi.fn(async () => []),
    setMembershipPeriodEnd: vi.fn(async () => {}),
  } satisfies SyncApi;
}

async function statusOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return err.status;
    throw err;
  }
  return 200;
}

beforeEach(() => resetDatabase());
afterAll(() => prisma.$disconnect());

describe("receiveWhopWebhook", () => {
  it("handles a signed event once and records it", async () => {
    const api = fakeApi();
    const { raw, headers } = signed({ type: "membership.activated", data: { id: "mem_1" } });

    const first = await receiveWhopWebhook(raw, headers, { secret: SECRET, api });
    const again = await receiveWhopWebhook(raw, headers, { secret: SECRET, api });

    expect(first).toMatchObject({ duplicate: false, result: { outcome: "ignored" } });
    expect(again).toEqual({ duplicate: true });
    expect(api.retrieveMembership).toHaveBeenCalledTimes(1);
    const event = await prisma.webhookEvent.findUniqueOrThrow({ where: { id: "msg_1" } });
    expect(event).toMatchObject({ provider: "WHOP", type: "membership.activated" });
    expect(event.processedAt).not.toBeNull();
  });

  it("rejects a wrong signature and a changed body", async () => {
    const api = fakeApi();
    const wrong = signed({ type: "membership.activated", data: { id: "mem_1" } }, "msg_1", "other");
    const changed = signed({ type: "membership.activated", data: { id: "mem_1" } });

    expect(
      await statusOf(receiveWhopWebhook(wrong.raw, wrong.headers, { secret: SECRET, api })),
    ).toBe(401);
    expect(
      await statusOf(
        receiveWhopWebhook(changed.raw.replace("mem_1", "mem_2"), changed.headers, {
          secret: SECRET,
          api,
        }),
      ),
    ).toBe(401);
    expect(await prisma.webhookEvent.count()).toBe(0);
    expect(api.retrieveMembership).not.toHaveBeenCalled();
  });

  it("tries a failed event again on the next delivery", async () => {
    const api = fakeApi();
    api.retrieveMembership.mockRejectedValueOnce(new Error("Whop is down"));
    const { raw, headers } = signed({ type: "membership.updated", data: { id: "mem_1" } });

    await expect(receiveWhopWebhook(raw, headers, { secret: SECRET, api })).rejects.toThrow(
      "Whop is down",
    );
    const retried = await receiveWhopWebhook(raw, headers, { secret: SECRET, api });

    expect(retried.duplicate).toBe(false);
    expect(api.retrieveMembership).toHaveBeenCalledTimes(2);
    expect(
      (await prisma.webhookEvent.findUniqueOrThrow({ where: { id: "msg_1" } })).processedAt,
    ).not.toBeNull();
  });
});

describe("handleWhopEvent", () => {
  it("reads the membership from membership events", async () => {
    const api = fakeApi();
    await handleWhopEvent({ type: "membership.deactivated", data: { id: "mem_9" } }, api);
    await handleWhopEvent(
      { type: "membership.cancel_at_period_end_changed", data: { membership: { id: "mem_8" } } },
      api,
    );
    expect(api.retrieveMembership.mock.calls.map(([id]) => id)).toEqual(["mem_9", "mem_8"]);
  });

  it("reads the payment and then its membership from payment events", async () => {
    const api = fakeApi();
    await handleWhopEvent({ type: "payment.succeeded", data: { id: "pay_1" } }, api);
    expect(api.retrievePayment).toHaveBeenCalledWith("pay_1");
    expect(api.retrieveMembership).toHaveBeenCalledWith("mem_from_payment");
  });

  it("ignores other events", async () => {
    const api = fakeApi();
    expect(await handleWhopEvent({ type: "refund.created", data: { id: "rf_1" } }, api)).toEqual({
      outcome: "ignored",
      reason: "refund.created",
    });
    expect(api.retrieveMembership).not.toHaveBeenCalled();
    expect(api.retrievePayment).not.toHaveBeenCalled();
  });
});
