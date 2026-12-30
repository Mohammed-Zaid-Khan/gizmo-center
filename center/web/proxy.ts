import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "gc_staff_session";

/**
 * Quick check before a page loads: no login cookie → go to /login.
 * This is only a shortcut. The real check happens on the API for every request.
 */
export function proxy(request: NextRequest) {
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);
  if (!hasSession) {
    const url = new URL("/login", request.url);
    const back = request.nextUrl.pathname + request.nextUrl.search;
    if (back !== "/") url.searchParams.set("next", back);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // every page except the logged-out pages, the API pass-through and static files
  matcher: ["/((?!login|signup|verify-email|forgot-password|reset-password|api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
