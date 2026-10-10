import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;

  if (pathname === "/") {
    const error = searchParams.get("error");
    if (!error) return NextResponse.next();

    const url = new URL("/login", request.url);
    url.searchParams.set("error", error);
    return NextResponse.redirect(url);
  }

  if (getSessionCookie(request)) return NextResponse.next();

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
