import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { ADMIN_COOKIE_PREFIX, ROOT_COOKIE } from "@admin/lib/auth-cookies";

export function proxy(request: NextRequest) {
  if (
    getSessionCookie(request, { cookiePrefix: ADMIN_COOKIE_PREFIX }) ||
    request.cookies.has(ROOT_COOKIE)
  ) {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL("/sign-in", request.url));
}

export const config = {
  matcher: [
    "/((?!api|_next|sign-in|forgot-password|reset-password|logo.svg|favicon.ico|icon.png|apple-icon.png).*)",
  ],
};
