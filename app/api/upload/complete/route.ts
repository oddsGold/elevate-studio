import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { completeUpload } from "@/server/modules/uploads";

export const POST = authedRoute(async (req, { session }) => {
  const file = await completeUpload(session.user.id, await req.json().catch(() => ({})));
  return NextResponse.json(file);
});
