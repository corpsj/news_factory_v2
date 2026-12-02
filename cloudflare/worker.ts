import { default as handler } from "../.open-next/worker.js";
import type { CrawlJob, Env } from "../src/lib/cf/bindings";
import { processCrawlJob, runScheduled } from "../src/lib/pipeline/jobs";

type Ctx = { waitUntil(p: Promise<unknown>): void };
type QueueBatch = {
  messages: { body: CrawlJob; ack(): void; retry(): void }[];
};

export default {
  fetch: handler.fetch,

  // 매시 정각: 설정된 KST 시각(기본 6/12/18시)이면 사이트별 수집 작업을 큐에 넣는다.
  async scheduled(_event: unknown, env: Env, ctx: Ctx) {
    ctx.waitUntil(
      runScheduled(env).then(
        (r) => console.log("[scheduled]", JSON.stringify(r)),
        (e) => console.error("[scheduled] failed", e),
      ),
    );
  },

  // 큐 소비자: 메시지 한 건 = 사이트 하나. 실패는 crawl_logs에 남기고 재시도하지 않는다(중복 방지).
  async queue(batch: QueueBatch, env: Env) {
    for (const msg of batch.messages) {
      try {
        const r = await processCrawlJob(env, msg.body);
        console.log(`[crawl] ${r.siteId} ${r.status} found=${r.found} new=${r.inserted} failed=${r.failed}`);
      } catch (e) {
        console.error(`[crawl] ${msg.body?.siteId} 처리 실패`, e);
      }
      msg.ack();
    }
  },
};

export * from "../.open-next/worker.js";
