import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { leaveEditSession, touchEditSession } from "@/server/modules/projects/sessions";

type Params = { id: string };

export const POST = authedRoute<Params>(async (req, { params, session }) => {
  const { id } = await params;
  const status = await touchEditSession(session.user.id, id, await req.json().catch(() => ({})));
  return NextResponse.json(status);
});

export const DELETE = authedRoute<Params>(async (req, { params, session }) => {
  const { id } = await params;
  await leaveEditSession(session.user.id, id, await req.json().catch(() => ({})));
  return NextResponse.json({ ok: true });
});
