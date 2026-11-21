import "server-only";
import { unwrapWebhook, WebhookVerificationError } from "@whop/sdk/helpers";
import { prisma } from "@/server/db";
import { Prisma } from "@/server/generated/prisma/client";
import { badRequest, unauthorized } from "@/server/http/errors";
import { syncWhopMembership, syncWhopPayment, type SyncApi } from "./sync";

type WhopEvent = { type?: unknown; data?: unknown };

function stringField(source: unknown, key: string) {
  if (!source || typeof source !== "object") return null;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" && value ? value : null;
}

function membershipIdOf(data: unknown) {
  const id = stringField(data, "id");
  if (id?.startsWith("mem_")) return id;
  const nested =
    data && typeof data === "object" ? (data as { membership?: unknown }).membership : null;
  return stringField(data, "membership_id") ?? stringField(nested, "id");
}

export async function handleWhopEvent(event: WhopEvent, api: SyncApi, now = new Date()) {
  const type = typeof event.type === "string" ? event.type : "";
  if (type.startsWith("membership.")) {
    const membershipId = membershipIdOf(event.data);
    if (membershipId) return syncWhopMembership(membershipId, api, now);
  }
  if (type.startsWith("payment.")) {
    const paymentId = stringField(event.data, "id");
    if (paymentId) return syncWhopPayment(paymentId, api, now);
  }
  return { outcome: "ignored", reason: type || "no type" } as const;
}

export async function receiveWhopWebhook(
  raw: string,
  headers: Record<string, string>,
  options: { secret: string; api: SyncApi; now?: Date },
) {
  let event: WhopEvent;
  try {
    event = unwrapWebhook<WhopEvent>(raw, { headers, key: options.secret });
  } catch (err) {
    if (err instanceof WebhookVerificationError) throw unauthorized();
    throw err;
  }

  const id = headers["webhook-id"];
  if (!id) throw badRequest("Missing webhook-id");
  const type = typeof event.type === "string" ? event.type : "unknown";

  const seen = await prisma.webhookEvent.findUnique({ where: { id } });
  if (seen?.processedAt) return { duplicate: true as const };
  if (!seen) {
    try {
      await prisma.webhookEvent.create({ data: { id, provider: "WHOP", type } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return { duplicate: true as const };
      }
      throw err;
    }
  }

  const result = await handleWhopEvent(event, options.api, options.now);
  await prisma.webhookEvent.update({ where: { id }, data: { processedAt: new Date() } });
  return { duplicate: false as const, result };
}
