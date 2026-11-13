import { NextResponse } from "next/server";
import { route } from "@/server/http/route";
import { viewerFrom } from "@/server/viewer";

export const GET = route(async (req) => {
  const viewer = await viewerFrom(req.headers);
  if (!viewer) return NextResponse.json({});

  return NextResponse.json({
    user: { id: viewer.userId, name: viewer.name, email: viewer.email, image: viewer.image },
    expires: viewer.expiresAt.toISOString(),
  });
});
