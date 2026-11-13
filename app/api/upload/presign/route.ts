import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { presignUpload } from "@/server/modules/uploads";
import { actingUserId } from "@/server/viewer";
import { uploadPresignSchema } from "@/shared/schemas/upload";

export const POST = authedRoute(async (req, { viewer }) => {
  const body = await req.json().catch(() => ({}));
  const userId = viewer.serviceAccount
    ? await actingUserId(viewer, uploadPresignSchema.parse(body).targetId)
    : viewer.userId;
  const upload = await presignUpload(userId, body, { unlimited: viewer.serviceAccount });
  return NextResponse.json(upload);
});
