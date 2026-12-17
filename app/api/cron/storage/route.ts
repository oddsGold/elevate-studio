import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { purgeDeletedStorage } from "@/server/modules/accounts/deletion";

export const maxDuration = 60;

export const GET = cronRoute(async () => NextResponse.json(await purgeDeletedStorage()));
