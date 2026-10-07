import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { presignUpload } from "@/server/modules/uploads";

export const POST = authedRoute(async (req, { session }) => {
  const upload = await presignUpload(session.user.id, await req.json().catch(() => ({})));
  return NextResponse.json(upload);
});
