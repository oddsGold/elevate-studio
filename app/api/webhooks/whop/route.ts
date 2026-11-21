import { NextResponse } from "next/server";
import { env } from "@/server/env";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { receiveWhopWebhook } from "@/server/modules/billing/webhooks";
import { whopSyncApi } from "@/server/modules/billing/whop";

export const maxDuration = 60;

export const POST = route(async (req) => {
  const secret = env.WHOP_WEBHOOK_SECRET;
  if (!secret) throw notFound("Page");
  const received = await receiveWhopWebhook(await req.text(), Object.fromEntries(req.headers), {
    secret,
    api: whopSyncApi(),
  });
  return NextResponse.json({ ok: true, duplicate: received.duplicate });
});
