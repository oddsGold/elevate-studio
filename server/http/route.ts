import "server-only";
import type { NextRequest } from "next/server";
import { auth, type Session } from "@/server/auth";
import { forbidden, toErrorResponse, unauthorized } from "@/server/http/errors";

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
  handler: Handler<P, { session: Session }>,
  options: AuthOptions = {},
) {
  return route<P>(async (req, ctx) => {
    const session = await auth.api.getSession({ headers: req.headers });
    if (!session) throw unauthorized();
    if (options.role && session.user.role !== options.role) throw forbidden();
    return handler(req, { ...ctx, session });
  });
}
