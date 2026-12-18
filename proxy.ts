import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { getSwitches } from "@/server/modules/system";
import { viewerFrom } from "@/server/viewer";
import { SERVICE_ACCOUNT_COOKIE } from "@/shared/constants/service-account";

const OPEN_IN_MAINTENANCE = ["/login"];
const SIGNED_IN_PATHS = ["/editor", "/projects", "/usage", "/billing", "/settings", "/storage"];

function needsSession(pathname: string) {
  return (
    pathname === "/" ||
    SIGNED_IN_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
  );
}

async function underMaintenance(request: NextRequest) {
  if (!(await getSwitches()).maintenance) return false;
  const viewer = await viewerFrom(request.headers).catch(() => null);
  return !viewer || viewer.serviceAccount || viewer.role !== "ADMIN";
}

export async function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;

  if (!OPEN_IN_MAINTENANCE.includes(pathname) && (await underMaintenance(request))) {
    return NextResponse.rewrite(new URL("/maintenance", request.url));
  }
  if (!needsSession(pathname)) return NextResponse.next();

  if (pathname === "/") {
    const error = searchParams.get("error");
    if (!error) return NextResponse.next();

    const url = new URL("/login", request.url);
    url.searchParams.set("error", error);
    return NextResponse.redirect(url);
  }

  if (getSessionCookie(request) || request.cookies.has(SERVICE_ACCOUNT_COOKIE)) {
    return NextResponse.next();
  }

  const url = new URL("/login", request.url);
  url.searchParams.set("callbackUrl", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api/|_next/|.*\\.).*)"],
};
