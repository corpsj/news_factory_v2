import pLimit from "p-limit";
import { SITES, SITES_BY_ID } from "@/config/sites";
import { createHttpClient } from "@/lib/crawl/http";
import { PARSERS } from "@/lib/crawl/parsers";
import { processImages } from "@/lib/crawl/images";
import { contentToArticleBody } from "@/lib/ai/batch-generate";
import type {
  CrawlOptions,
  CrawlRunResult,
  CrawlSiteResult,
  CrawlerDependencies,
  ParsedArticle,
  SiteConfig,
} from "@/types/crawler";

const DEFAULT_LIMIT_PER_SITE = 5;
const DEFAULT_DELAY_MS = 900;

async function isDuplicate(deps: CrawlerDependencies, originId: string): Promise<boolean> {
  const existingResponse = await deps.db
    .from("press_releases")
    .select("id")
    .eq("origin_id", originId)
    .maybeSingle();

  if (existingResponse.error) {
    throw new Error(existingResponse.error.message);
  }

  return Boolean(existingResponse.data?.id);
}

async function insertArticle(deps: CrawlerDependencies, article: ParsedArticle): Promise<void> {
  const insertResponse = await deps.db
    .from("press_releases")
    .insert({
      origin_id: article.originId,
      source: article.source,
      title: article.title,
      content: article.body,
      link: article.originalLink,
      images: article.imageUrls,
      attachments: article.attachmentUrls,
      published_at: article.date,
      status: "collected",
    })
    .select("id")
    .single();

  if (insertResponse.error) {
    throw new Error(insertResponse.error.message);
  }

  const pressReleaseId = insertResponse.data.id;

  try {
    const body = contentToArticleBody(article.body);
    if (!body) {
      console.warn(`[insertArticle] Empty body after processing for ${article.originId}`);
    }

    const articleInsert = await deps.db.from("articles").insert({
      press_release_id: pressReleaseId,
      title: article.title,
      body,
      images: article.imageUrls,
      category: "press_release",
      source: article.source,
      source_url: article.originalLink,
      status: "generated",
    });

    if (articleInsert.error) {
      throw new Error(articleInsert.error.message);
    }

    // 두 번의 insert 사이에 중단돼도 'collected'로 남아 발행 단계가 이어서 처리한다.
    const done = await deps.db
      .from("press_releases")
      .update({ status: "processed", processed_at: new Date().toISOString() })
      .eq("id", pressReleaseId);
    if (done.error) {
      throw new Error(done.error.message);
    }
  } catch (error) {
    try {
      const cleanupResponse = await deps.db.from("press_releases").delete().eq("id", pressReleaseId);
      if (cleanupResponse.error) {
        throw new Error(cleanupResponse.error.message);
      }
    } catch (cleanupError) {
      console.error(`[insertArticle] Failed to cleanup orphaned press_release ${pressReleaseId}:`, cleanupError);
    }

    throw error;
  }

}

async function writeCrawlLog(
  deps: CrawlerDependencies,
  site: SiteConfig,
  result: CrawlSiteResult,
  startedAt: string,
): Promise<void> {
  const { error } = await deps.db.from("crawl_logs").insert({
    site_name: site.name,
    site_url: site.listUrl,
    status: result.status,
    articles_found: result.found,
    articles_new: result.inserted,
    error_message: result.errorMessage ?? null,
    started_at: startedAt,
    completed_at: new Date().toISOString(),
  });

  if (error) {
    console.error(`[${site.id}] Failed to write crawl log: ${error.message}`);
  }
}

export async function crawlSite(
  site: SiteConfig,
  deps: CrawlerDependencies,
  options: Required<Omit<CrawlOptions, "siteIds" | "dateRange" | "httpTimeoutMs" | "httpAttempts" | "signal">> & { dateRange?: CrawlOptions["dateRange"]; signal?: AbortSignal },
  onComplete?: (result: CrawlSiteResult) => void,
): Promise<CrawlSiteResult> {
  if (options.signal?.aborted) {
    const skipped: CrawlSiteResult = {
      siteId: site.id,
      siteName: site.name,
      found: 0,
      inserted: 0,
      failed: 0,
      status: "failed",
      errorMessage: "시간 초과",
    };
    onComplete?.(skipped);
    return skipped;
  }

  const startedAt = new Date().toISOString();
  let errorMessage: string | undefined;

  console.log(`Crawling ${site.name}...`);

  try {
    const parser = PARSERS[site.type];
    const maxPages = Math.min(options.maxPages ?? 1, 5);
    const allArticles: ParsedArticle[] = [];
    const seenIds = new Set<string>();
    const totalPages = site.paginationParam ? maxPages : 1;

    for (let page = 1; page <= totalPages; page += 1) {
      const pageUrl =
        !site.paginationParam || page === 1
          ? site.listUrl
          : site.listUrl +
            (site.listUrl.includes("?") ? "&" : "?") +
            site.paginationParam +
            "=" +
            page;

      const listHtml = await deps.fetchHtml(pageUrl);
      const pageArticles = await parser({
        site,
        listHtml,
        fetchHtml: deps.fetchHtml,
        limit: options.limitPerSite,
        delayMs: options.delayMs,
      });

      if (pageArticles.length === 0) {
        break;
      }

      for (const article of pageArticles) {
        if (seenIds.has(article.originId)) {
          continue;
        }
        seenIds.add(article.originId);
        allArticles.push(article);
      }

      if (
        options.dateRange?.from &&
        pageArticles.every((article) => article.date < options.dateRange!.from)
      ) {
        break;
      }
    }

    const articles = options.dateRange
      ? allArticles.filter(
          (article) =>
            article.date >= options.dateRange!.from &&
            article.date <= options.dateRange!.to,
        )
      : allArticles;

    console.log(`Found ${articles.length} articles from ${site.name}`);

    let inserted = 0;
    let failed = 0;

    for (const article of articles) {
      if (options.signal?.aborted) break; // 마감 후에는 이미지 없이 저장하지 않고 다음 실행으로 넘긴다
      try {
        if (await isDuplicate(deps, article.originId)) continue;
        if (article.imageUrls.length > 0) {
          try {
            article.imageUrls = await processImages({
              imageUrls: article.imageUrls,
              originId: article.originId,
              articleDate: article.date,
              fetchBinary: deps.fetchBinary,
              media: deps.media,
              images: deps.images,
              signal: options.signal,
            });
          } catch (imgError) {
            console.error(`[${site.id}] Image processing failed for ${article.originId}:`, imgError);
            article.imageUrls = [];
          }
        }
        await insertArticle(deps, article);
        inserted += 1;
      } catch (error) {
        // 같은 사이트를 동시에 처리하던 다른 작업이 먼저 저장한 글(UNIQUE 충돌)은 실패가 아니다.
        if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) continue;
        failed += 1;
        console.error(`[${site.id}] Failed to save article ${article.originId}:`, error);
      }
    }

    const status: CrawlSiteResult["status"] =
      failed > 0 ? (inserted > 0 ? "partial" : "failed") : "success";

    const result: CrawlSiteResult = {
      siteId: site.id,
      siteName: site.name,
      found: articles.length,
      inserted,
      failed,
      status,
      errorMessage,
    };

    await writeCrawlLog(deps, site, result, startedAt);
    onComplete?.(result);
    return result;
  } catch (error) {
    errorMessage = error instanceof Error ? error.message : "Unknown crawl error";

    const failedResult: CrawlSiteResult = {
      siteId: site.id,
      siteName: site.name,
      found: 0,
      inserted: 0,
      failed: 1,
      status: "failed",
      errorMessage,
    };

    await writeCrawlLog(deps, site, failedResult, startedAt);
    onComplete?.(failedResult);
    return failedResult;
  }
}

export type CrawlRunDeps = {
  db: CrawlerDependencies["db"];
  media: CrawlerDependencies["media"];
  images?: CrawlerDependencies["images"];
};

/** 여러 사이트를 동시성 제한을 두고 수집한다(GitHub Actions·로컬 스크립트용). */
export async function runCrawler(
  options: CrawlOptions,
  deps: CrawlRunDeps,
  onSiteComplete?: (result: CrawlSiteResult) => void,
): Promise<CrawlRunResult> {
  const http = createHttpClient({
    timeoutMs: options.httpTimeoutMs,
    attempts: options.httpAttempts,
    signal: options.signal,
  });
  const crawlerDeps: CrawlerDependencies = {
    ...deps,
    fetchHtml: http.fetchHtml,
    fetchBinary: http.fetchBinary,
  };
  const normalized = {
    limitPerSite: options.limitPerSite ?? DEFAULT_LIMIT_PER_SITE,
    delayMs: options.delayMs ?? DEFAULT_DELAY_MS,
    siteConcurrency: options.siteConcurrency ?? 5,
    maxPages: options.maxPages ?? 1,
    dateRange: options.dateRange,
    signal: options.signal,
  };

  const ids = options.siteIds?.length ? options.siteIds : SITES.map((s) => s.id);
  const sites = ids.map((id) => {
    const site = SITES_BY_ID.get(id);
    if (!site) throw new Error(`Unknown site id: ${id}`);
    return site;
  });
  const limit = pLimit(normalized.siteConcurrency);

  const results = (
    await Promise.allSettled(
      sites.map((site) => limit(() => crawlSite(site, crawlerDeps, normalized, onSiteComplete))),
    )
  ).map((result, index): CrawlSiteResult => {
    if (result.status === "fulfilled") return result.value;
    return {
      siteId: sites[index].id,
      siteName: sites[index].name,
      found: 0,
      inserted: 0,
      failed: 1,
      status: "failed",
      errorMessage: result.reason instanceof Error ? result.reason.message : "Unknown error",
    };
  });

  return {
    totalSites: results.length,
    totalFound: results.reduce((n, r) => n + r.found, 0),
    totalInserted: results.reduce((n, r) => n + r.inserted, 0),
    totalFailed: results.reduce((n, r) => n + r.failed, 0),
    results,
  };
}
