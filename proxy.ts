import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { SERVICE_ACCOUNT_COOKIE } from "@/shared/constants/service-account";

export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;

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
  matcher: [
    "/",
    "/editor",
    "/projects/:path*",
    "/usage/:path*",
    "/billing/:path*",
    "/settings/:path*",
    "/storage/:path*",
    "/admin/:path*",
  ],
};
