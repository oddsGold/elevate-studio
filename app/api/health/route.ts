import { NextResponse } from "next/server";
import { route } from "@/server/http/route";
import { prisma } from "@/server/db";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await prisma.$queryRaw`SELECT 1`;
  return NextResponse.json({ ok: true });
});
