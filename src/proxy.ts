import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { SITE_COOKIE, hasCronBearer, verifySession } from "@/lib/auth/site-session";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 외부 API(/api/v1)는 API 키, 로그인·이미지 경로는 공개, 크론 경로는 자체 시크릿으로 보호한다.
  if (
    pathname === "/password" ||
    pathname.startsWith("/api/v1/") ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/media/")
  ) {
    return NextResponse.next();
  }

  const { env } = await getCloudflareContext({ async: true });
  const secrets = env as unknown as { AUTH_SECRET?: string; CRON_SECRET?: string };

  const loggedIn = await verifySession(secrets.AUTH_SECRET, request.cookies.get(SITE_COOKIE)?.value);
  if (loggedIn) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    if (hasCronBearer(request, secrets.CRON_SECRET)) return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.redirect(new URL("/password", request.url));
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
