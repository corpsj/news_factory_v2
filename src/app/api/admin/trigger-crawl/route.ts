import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cf/bindings";
import { enqueueCrawl } from "@/lib/pipeline/jobs";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function positiveInt(value: unknown, max: number): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : undefined;
}

/** 관리자 수동 수집: 사이트마다 큐 작업을 만들고, 진행 상황은 /api/admin/pipeline-runs 로 조회한다. 인증은 미들웨어가 맡는다. */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      siteIds?: unknown;
      maxPages?: unknown;
      limitPerSite?: unknown;
      dateRange?: { from?: unknown; to?: unknown };
    };

    const siteIds = Array.isArray(body.siteIds)
      ? body.siteIds.filter((id): id is string => typeof id === "string")
      : undefined;

    const from = body.dateRange?.from;
    const to = body.dateRange?.to;
    const dateRange =
      typeof from === "string" && typeof to === "string" && DATE_RE.test(from) && DATE_RE.test(to)
        ? { from, to }
        : undefined;

    const triggeredAt = new Date().toISOString();
    const env = await getEnv();
    const queued = await enqueueCrawl(env, {
      siteIds,
      maxPages: positiveInt(body.maxPages, 5),
      limitPerSite: positiveInt(body.limitPerSite, 50),
      dateRange,
    });

    return NextResponse.json({ triggered: true, triggeredAt, totalSites: queued.queued });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const status = message.startsWith("Unknown site IDs") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
