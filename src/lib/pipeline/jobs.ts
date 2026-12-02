import { SITES, SITES_BY_ID } from "@/config/sites";
import type { CrawlJob, Env } from "@/lib/cf/bindings";
import { runCrawlJob } from "@/lib/crawl/crawler";
import { createDb } from "@/lib/db";
import { generateEmbeddedPressReleaseArticles } from "@/lib/ai/batch-generate";

const SEND_BATCH_SIZE = 100;
const JOB_DEADLINE_MS = 10 * 60 * 1000;
const DEFAULT_MAX_PAGES = 2;
const DEFAULT_LIMIT_PER_SITE = 5;

export type EnqueueOptions = {
  siteIds?: string[];
  maxPages?: number;
  limitPerSite?: number;
  dateRange?: { from: string; to: string };
};

export function kstHour(now = new Date()): number {
  return (now.getUTCHours() + 9) % 24;
}

/** 사이트마다 큐 메시지 한 건을 보낸다. 모르는 사이트 ID가 있으면 아무것도 보내지 않고 오류를 던진다. */
export async function enqueueCrawl(
  env: Pick<Env, "CRAWL_QUEUE">,
  options: EnqueueOptions = {},
): Promise<{ queued: number; siteIds: string[] }> {
  const ids = options.siteIds?.length ? options.siteIds : SITES.map((s) => s.id);
  const unknown = ids.filter((id) => !SITES_BY_ID.has(id));
  if (unknown.length > 0) throw new Error(`Unknown site IDs: ${unknown.join(", ")}`);

  const jobs: CrawlJob[] = ids.map((siteId) => ({
    siteId,
    maxPages: options.maxPages ?? DEFAULT_MAX_PAGES,
    limitPerSite: options.limitPerSite ?? DEFAULT_LIMIT_PER_SITE,
    dateRange: options.dateRange,
  }));

  for (let i = 0; i < jobs.length; i += SEND_BATCH_SIZE) {
    await env.CRAWL_QUEUE.sendBatch(jobs.slice(i, i + SEND_BATCH_SIZE).map((body) => ({ body })));
  }
  return { queued: jobs.length, siteIds: ids };
}

/** Cron Trigger(매시 정각)에서 호출: 설정된 시각(KST)에만 활성 사이트를 큐에 넣는다. */
export async function runScheduled(env: Env, now = new Date()) {
  const db = createDb(env.DB);
  const { data: settings } = await db
    .from("crawl_settings")
    .select("enabled_site_ids,schedule_hours")
    .eq("id", 1)
    .maybeSingle();

  const hour = kstHour(now);
  const hours = (settings?.schedule_hours as number[] | undefined) ?? [6, 12, 18];
  if (hours.length > 0 && !hours.includes(hour)) {
    return { skipped: true as const, reason: `KST ${hour}시는 예약 시각 [${hours.join(", ")}]이 아닙니다` };
  }

  // 수집 단계에서 못 끝낸 보도자료가 있으면 기사로 발행한다(보통 0건).
  const publish = await generateEmbeddedPressReleaseArticles({ limit: 100 }, db).catch((e) => ({
    total: 0,
    generated: 0,
    failed: 0,
    error: e instanceof Error ? e.message : String(e),
  }));

  const enabled = settings?.enabled_site_ids as string[] | undefined;
  const queued = await enqueueCrawl(env, { siteIds: enabled && enabled.length > 0 ? enabled : undefined });
  return { skipped: false as const, hour, publish, ...queued };
}

/** 큐 소비자: 메시지 하나(사이트 하나)를 처리한다. 사이트별 성패는 crawl_logs에 기록된다. */
export async function processCrawlJob(env: Env, job: CrawlJob) {
  const deadline = AbortSignal.timeout(JOB_DEADLINE_MS);
  return runCrawlJob(job, {
    db: createDb(env.DB),
    media: env.MEDIA,
    images: env.IMAGES,
    signal: deadline,
  });
}
