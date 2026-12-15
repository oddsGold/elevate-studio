import { NextResponse } from "next/server";
import { route } from "@/server/http/route";
import { confirmChangedEmail } from "@/server/modules/accounts";

export const GET = route(async (req) => {
  const token = req.nextUrl.searchParams.get("token");
  const confirmed = token ? await confirmChangedEmail(token) : false;
  const url = new URL("/login", req.url);
  if (confirmed) url.searchParams.set("confirmed", "1");
  else url.searchParams.set("error", "INVALID_TOKEN");
  return NextResponse.redirect(url);
});
