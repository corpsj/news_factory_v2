import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cf/bindings";
import { hasCronBearer } from "@/lib/auth/site-session";
import { enqueueCrawl, runScheduled } from "@/lib/pipeline/jobs";

export const dynamic = "force-dynamic";

/**
 * 운영·자동화용 수동 트리거 (Authorization: Bearer CRON_SECRET).
 * 정기 실행은 Cron Trigger가 담당하며, 이 경로는 같은 작업을 즉시 큐에 넣는다.
 *  - 기본: 모든 사이트를 예약 시각 조건 없이 큐에 넣는다.
 *  - ?scheduled=1: Cron Trigger와 동일하게 설정(예약 시각 KST, 활성 사이트)을 따른다.
 */
export async function GET(request: Request) {
  const env = await getEnv();
  if (!hasCronBearer(request, env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    if (url.searchParams.get("scheduled") === "1") {
      return NextResponse.json(await runScheduled(env));
    }
    return NextResponse.json({ skipped: false, ...(await enqueueCrawl(env)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
