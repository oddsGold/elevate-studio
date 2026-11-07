import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { expireStaleHolds } from "@/server/modules/usage/ledger";

export const maxDuration = 60;

export const GET = cronRoute(async () => NextResponse.json(await expireStaleHolds()));
