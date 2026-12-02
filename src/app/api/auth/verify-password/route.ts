import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cf/bindings";
import { SESSION_TTL_SEC, SITE_COOKIE, safeEqual, signSession } from "@/lib/auth/site-session";

export async function POST(request: Request) {
  try {
    const env = await getEnv();
    const sitePassword = env.SITE_PASSWORD?.trim();
    if (!sitePassword || !env.AUTH_SECRET) {
      console.error("[Auth] SITE_PASSWORD 또는 AUTH_SECRET이 설정되지 않았습니다");
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    const { password } = (await request.json()) as { password?: string };
    if (typeof password !== "string" || !safeEqual(password.trim(), sitePassword)) {
      return NextResponse.json({ error: "Invalid password" }, { status: 401 });
    }

    const response = NextResponse.json({ success: true });
    response.cookies.set(SITE_COOKIE, await signSession(env.AUTH_SECRET), {
      httpOnly: true,
      secure: new URL(request.url).protocol === "https:",
      sameSite: "lax",
      maxAge: SESSION_TTL_SEC,
      path: "/",
    });
    return response;
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
}
