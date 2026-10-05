import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { abortUpload } from "@/server/modules/uploads";

export const POST = authedRoute(async (req, { session }) => {
  await abortUpload(session.user.id, await req.json().catch(() => ({})));
  return NextResponse.json({ success: true });
});
