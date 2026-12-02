import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cf/bindings";
import { hasCronBearer } from "@/lib/auth/site-session";
import { executeD1 } from "@/lib/db/d1";
import type { QuerySpec } from "@/lib/db/query";

export const dynamic = "force-dynamic";

/**
 * GitHub Actions·로컬 스크립트가 D1을 쓰기 위한 질의 실행 API (Authorization: Bearer CRON_SECRET 전용).
 * 본문은 질의 빌더가 만든 QuerySpec이며 테이블·열은 executeD1이 화이트리스트/식별자 규칙으로 검증한다.
 */
export async function POST(request: Request) {
  const env = await getEnv();
  if (!hasCronBearer(request, env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const spec = (await request.json().catch(() => null)) as QuerySpec | null;
  if (!spec || typeof spec.table !== "string" || typeof spec.action !== "string") {
    return NextResponse.json({ error: "Invalid query spec" }, { status: 400 });
  }
  return NextResponse.json(await executeD1(env.DB, spec));
}
