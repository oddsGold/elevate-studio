import { NextResponse } from "next/server";
import { route } from "@/server/http/route";
import { auth } from "@/server/auth";

export const GET = route(async (req) => {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({});

  const { user } = session;
  return NextResponse.json({
    user: { id: user.id, name: user.name, email: user.email, image: user.image ?? null },
    expires: session.session.expiresAt.toISOString(),
  });
});
