import { NextResponse } from "next/server";
import { authedRoute } from "@/server/http/route";
import { abortUpload } from "@/server/modules/uploads";
import { actingUploadUserId } from "@/server/viewer";
import { uploadIdSchema } from "@/shared/schemas/upload";

export const POST = authedRoute(async (req, { viewer }) => {
  const body = await req.json().catch(() => ({}));
  const userId = viewer.serviceAccount
    ? await actingUploadUserId(viewer, uploadIdSchema.parse(body).uploadId)
    : viewer.userId;
  await abortUpload(userId, body);
  return NextResponse.json({ success: true });
});
