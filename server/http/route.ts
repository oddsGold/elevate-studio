import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { env } from "@/server/env";
import {
  badRequest,
  forbidden,
  notFound,
  toErrorResponse,
  unauthorized,
} from "@/server/http/errors";
import { assertProjectAction, type ProjectAction } from "@/server/modules/access";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifyProcessingRequest,
} from "@/server/modules/processing/signature";
import { getSwitches, maintenanceError } from "@/server/modules/system";
import { actingUserId, viewerFrom, type Viewer } from "@/server/viewer";

type Params = Record<string, string | string[]>;
type RouteContext<P extends Params> = { params: Promise<P> };

type Handler<P extends Params, Extra = object> = (
  req: NextRequest,
  ctx: RouteContext<P> & Extra,
) => Promise<Response>;

export function route<P extends Params = Params>(handler: Handler<P>) {
  return async (req: NextRequest, ctx: RouteContext<P>) => {
    try {
      return await handler(req, ctx);
    } catch (err) {
      return toErrorResponse(err);
    }
  };
}

type AuthOptions = { role?: "ADMIN" };

export function authedRoute<P extends Params = Params>(
  handler: Handler<P, { viewer: Viewer }>,
  options: AuthOptions = {},
) {
  return route<P>(async (req, ctx) => {
    const viewer = await viewerFrom(req.headers);
    if (!viewer) throw unauthorized();
    if (viewer.serviceAccount || viewer.role !== "ADMIN") {
      const { maintenance } = await getSwitches();
      if (maintenance) throw maintenanceError(maintenance.note);
    }
    if (options.role && (viewer.serviceAccount || viewer.role !== options.role)) throw forbidden();
    return handler(req, { ...ctx, viewer });
  });
}

export function projectRoute<P extends Params & { id: string }>(
  action: ProjectAction,
  handler: Handler<P, { viewer: Viewer; userId: string }>,
) {
  return authedRoute<P>(async (req, ctx) => {
    const { id } = await ctx.params;
    const userId = await actingUserId(ctx.viewer, id);
    if (!ctx.viewer.serviceAccount) await assertProjectAction(userId, action);
    return handler(req, { ...ctx, userId });
  });
}

export function internalRoute<P extends Params = Params>(handler: Handler<P, { body: unknown }>) {
  return route<P>(async (req, ctx) => {
    const secret = env.PROCESSING_HMAC_SECRET;
    if (!secret) throw notFound("Page");
    const raw = await req.text();
    const signed = verifyProcessingRequest({
      secret,
      timestamp: req.headers.get(TIMESTAMP_HEADER),
      signature: req.headers.get(SIGNATURE_HEADER),
      body: raw,
    });
    if (!signed) throw unauthorized();
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw badRequest("Invalid JSON");
    }
    return handler(req, { ...ctx, body });
  });
}

const digest = (value: string) => createHash("sha256").update(value).digest();

export function cronRoute<P extends Params = Params>(handler: Handler<P>) {
  return route<P>(async (req, ctx) => {
    const secret = env.CRON_SECRET;
    if (!secret) throw notFound("Page");
    const given = req.headers.get("authorization") ?? "";
    if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) throw unauthorized();
    return handler(req, ctx);
  });
}
