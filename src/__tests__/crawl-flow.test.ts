import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedArticle } from "@/types/crawler";
import type { ImagesLike, R2Like } from "@/lib/cf/bindings";
import { createDb, type Db } from "@/lib/db";
import { makeD1 } from "./helpers";

const articles: ParsedArticle[] = [];
vi.mock("@/lib/crawl/parsers", () => ({
  PARSERS: new Proxy({}, { get: () => async () => articles }),
}));

import { crawlSite } from "@/lib/crawl/crawler";
import { SITES } from "@/config/sites";
import { absolutizeMedia, processImages } from "@/lib/crawl/images";
import { enqueueCrawl, kstHour, runScheduled } from "@/lib/pipeline/jobs";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);

function fakeR2() {
  const store = new Map<string, { body: unknown; type?: string }>();
  const r2: R2Like = {
    async put(key, value, options) {
      store.set(key, { body: value, type: options?.httpMetadata?.contentType });
      return {};
    },
    async get() {
      return null;
    },
    async delete() {},
  };
  return { r2, store };
}

const article = (n: number): ParsedArticle => ({
  originId: `gwangju-city-${n}`,
  source: "광주시청",
  title: `보도자료 ${n}`,
  body: "<p>첫 문단</p><p>둘째 문단</p>",
  imageUrls: [`https://img.example.go.kr/${n}.png`],
  attachmentUrls: [],
  date: "2026-12-01",
  originalLink: `https://example.go.kr/${n}`,
});

let db: Db;
beforeEach(async () => {
  db = createDb(await makeD1());
  articles.length = 0;
});

const baseOptions = { limitPerSite: 5, delayMs: 0, siteConcurrency: 1, maxPages: 1 };

describe("사이트 수집 흐름", () => {
  it("새 글은 보도자료+기사+이미지(R2)+로그로 저장하고, 재실행하면 중복을 건너뛴다", async () => {
    articles.push(article(1), article(2));
    const { r2, store } = fakeR2();
    const deps = {
      db,
      media: r2,
      fetchHtml: async () => "<html></html>",
      fetchBinary: async () => PNG,
    };
    const site = SITES[0];

    const first = await crawlSite(site, deps, baseOptions);
    expect(first).toMatchObject({ found: 2, inserted: 2, failed: 0, status: "success" });

    const stored = await db.from("articles").select("title,body,images,category,source").order("title");
    expect(stored.data).toHaveLength(2);
    expect(stored.data![0].body).toBe("첫 문단\n\n둘째 문단");
    expect(stored.data![0].images).toEqual(["/media/gwangju/2026-12/gwangju-city-1/0.png"]);
    expect([...store.keys()]).toContain("gwangju/2026-12/gwangju-city-1/0.png");
    expect(store.get("gwangju/2026-12/gwangju-city-1/0.png")?.type).toBe("image/png");

    const second = await crawlSite(site, deps, baseOptions);
    expect(second).toMatchObject({ found: 2, inserted: 0, failed: 0 });
    expect(store.size).toBe(2); // 중복 글의 이미지는 다시 받지 않는다

    const logs = await db.from("crawl_logs").select("site_name,articles_found,articles_new").order("started_at");
    expect(logs.data).toHaveLength(2);
    expect(logs.data![0]).toMatchObject({ site_name: site.name, articles_found: 2, articles_new: 2 });
  });

  it("마감(abort) 후에는 이미지 없이 저장하지 않고 남겨 두어 다음 실행이 처리한다", async () => {
    articles.push(article(1), article(2));
    const ac = new AbortController();
    ac.abort();
    const deps = { db, media: fakeR2().r2, fetchHtml: async () => "<html></html>", fetchBinary: async () => PNG };
    // 접속 단계에서 이미 마감이면 사이트 전체가 실패로 기록되고 글은 저장되지 않는다.
    const res = await crawlSite(SITES[0], deps, { ...baseOptions, signal: ac.signal });
    expect(res.inserted).toBe(0);
    expect((await db.from("articles").select("id", { count: "exact", head: true })).count).toBe(0);
  });

  it("보도자료는 기사 저장까지 끝나면 processed 상태가 된다", async () => {
    articles.push(article(1));
    const deps = { db, media: fakeR2().r2, fetchHtml: async () => "<html></html>", fetchBinary: async () => PNG };
    await crawlSite(SITES[0], deps, baseOptions);
    const pr = await db.from("press_releases").select("status,processed_at").single();
    expect(pr.data.status).toBe("processed");
    expect(pr.data.processed_at).toBeTruthy();
  });

  it("사이트 접속에 실패하면 failed 로그를 남긴다", async () => {
    const deps = {
      db,
      media: fakeR2().r2,
      fetchHtml: async () => {
        throw new Error("connect ETIMEDOUT");
      },
      fetchBinary: async () => PNG,
    };
    const res = await crawlSite(SITES[0], deps, baseOptions);
    expect(res.status).toBe("failed");
    const logs = await db.from("crawl_logs").select("status,error_message");
    expect(logs.data![0]).toMatchObject({ status: "failed", error_message: "connect ETIMEDOUT" });
  });
});

describe("이미지 처리", () => {
  it("Images 바인딩이 있으면 WebP로 변환해 저장하고, 너무 작은 이미지는 건너뛴다", async () => {
    const { r2, store } = fakeR2();
    const sizes = [{ format: "image/png", width: 800, height: 600 }, { format: "image/png", width: 50, height: 50 }];
    let call = 0;
    const images: ImagesLike = {
      async info() {
        return sizes[call++];
      },
      input: () => ({
        transform: () => ({
          output: async () => ({ response: () => new Response(new Uint8Array([1, 2, 3])) }),
        }),
      }),
    };
    const out = await processImages({
      imageUrls: ["https://a/1.png", "https://a/2.png"],
      originId: "namgu-9",
      articleDate: "2026-11-30",
      fetchBinary: async () => PNG,
      media: r2,
      images,
    });
    expect(out).toEqual(["/media/namgu/2026-11/namgu-9/0.webp"]);
    expect(store.get("namgu/2026-11/namgu-9/0.webp")?.type).toBe("image/webp");
  });

  it("변환이 실패하면 원본을 저장하고, 이미지가 아닌 응답은 버린다", async () => {
    const { r2, store } = fakeR2();
    const images: ImagesLike = {
      info: async () => {
        throw new Error("unsupported");
      },
      input: () => {
        throw new Error("unreachable");
      },
    };
    const html = new TextEncoder().encode("<html>error</html>");
    const out = await processImages({
      imageUrls: ["https://a/1.png", "https://a/err"],
      originId: "x-1",
      articleDate: "2026-12-01",
      fetchBinary: async (url) => (url.endsWith("err") ? html : PNG),
      media: r2,
      images,
    });
    expect(out).toEqual(["/media/x/2026-12/x-1/0.png"]);
    expect(store.size).toBe(1);
  });

  it("외부 응답용으로 /media 경로를 절대 주소로 바꾼다", () => {
    expect(absolutizeMedia(["/media/a.webp", "https://x/y.png"], "https://nf.example.com/")).toEqual([
      "https://nf.example.com/media/a.webp",
      "https://x/y.png",
    ]);
  });
});

describe("큐·예약 실행", () => {
  const queue = () => {
    const sent: { siteId: string; maxPages?: number }[] = [];
    return {
      sent,
      env: { CRAWL_QUEUE: { send: async () => {}, sendBatch: async (m: { body: { siteId: string } }[]) => void sent.push(...m.map((x) => x.body)) } },
    };
  };

  it("사이트마다 메시지 한 건을 보내고, 모르는 사이트는 거부한다", async () => {
    const q = queue();
    const r = await enqueueCrawl(q.env, { siteIds: ["namgu", "donggu"], maxPages: 3 });
    expect(r.queued).toBe(2);
    expect(q.sent).toEqual([
      expect.objectContaining({ siteId: "namgu", maxPages: 3 }),
      expect.objectContaining({ siteId: "donggu", maxPages: 3 }),
    ]);
    await expect(enqueueCrawl(q.env, { siteIds: ["nowhere"] })).rejects.toThrow(/Unknown site IDs/);
    expect(q.sent).toHaveLength(2);
  });

  it("전체 사이트 수는 설정 시드(27개)와 같다", async () => {
    const q = queue();
    expect((await enqueueCrawl(q.env)).queued).toBe(SITES.length);
  });

  it("예약 시각(KST)이 아니면 건너뛰고, 맞으면 활성 사이트만 큐에 넣는다", async () => {
    const d1 = await makeD1();
    const q = queue();
    const env = { ...q.env, DB: d1 } as never;
    await createDb(d1).from("crawl_settings").update({ enabled_site_ids: ["namgu"] }).eq("id", 1);

    // UTC 21:00 = KST 06:00 → 실행, UTC 22:00 = KST 07:00 → 건너뜀
    expect(kstHour(new Date("2026-12-01T21:00:00Z"))).toBe(6);
    const run = await runScheduled(env, new Date("2026-12-01T21:00:00Z"));
    expect(run).toMatchObject({ skipped: false, queued: 1, siteIds: ["namgu"] });
    const skip = await runScheduled(env, new Date("2026-12-01T22:00:00Z"));
    expect(skip.skipped).toBe(true);
    expect(q.sent).toHaveLength(1);
  });
});
