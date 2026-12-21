import { NextResponse } from "next/server";
import { cronRoute } from "@/server/http/route";
import { purgeDeletedStorage } from "@/server/modules/accounts/deletion";
import { deleteFilesOfEndedAccess } from "@/server/modules/retention";

export const maxDuration = 60;

export const GET = cronRoute(async () =>
  NextResponse.json({
    purged: await purgeDeletedStorage(),
    endedAccess: await deleteFilesOfEndedAccess(),
  }),
);
