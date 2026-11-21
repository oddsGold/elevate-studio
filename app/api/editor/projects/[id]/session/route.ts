import { NextResponse } from "next/server";
import { projectRoute } from "@/server/http/route";
import { leaveEditSession, touchEditSession } from "@/server/modules/projects/sessions";

type Params = { id: string };

export const POST = projectRoute<Params>("read", async (req, { params, userId }) => {
  const { id } = await params;
  const status = await touchEditSession(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json(status);
});

export const DELETE = projectRoute<Params>("read", async (req, { params, userId }) => {
  const { id } = await params;
  await leaveEditSession(userId, id, await req.json().catch(() => ({})));
  return NextResponse.json({ ok: true });
});
