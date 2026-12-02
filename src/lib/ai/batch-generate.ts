import { load } from "cheerio";
import type { Element } from "domhandler";
import { getDb, type Db } from "@/lib/db";
import type {
  BatchGenerateOptions,
  BatchGenerateResult,
  PressReleaseForArticleGeneration,
} from "@/types/article";
import { stripNoiseFromBody } from "@/lib/crawl/parsers/common";

const BLOCK_TAGS = new Set([
  "p",
  "div",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "td",
  "th",
  "tr",
  "table",
  "ul",
  "ol",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "figure",
  "figcaption",
  "dd",
  "dt",
]);

function isLeafBlock(el: Element, $: ReturnType<typeof load>): boolean {
  return $(el)
    .children()
    .toArray()
    .every((child) => !BLOCK_TAGS.has((child as Element).tagName?.toLowerCase() ?? ""));
}

export function contentToArticleBody(html: string): string {
  if (!html) return "";
  const cleaned = stripNoiseFromBody(html);
  const $ = load(cleaned);
  $("script, style, img").remove();

  const paragraphs: string[] = [];

  $("*").each((_, el) => {
    const tag = (el as Element).tagName?.toLowerCase() ?? "";
    if (!BLOCK_TAGS.has(tag)) return;
    if (!isLeafBlock(el as Element, $)) return;

    const text = $(el)
      .text()
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) {
      paragraphs.push(text);
    }
  });

  if (paragraphs.length === 0) {
    const fallback = $.text()
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!fallback) return "";
    const result = fallback
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n\n");

    return result.replace(/\n{3,}/g, "\n\n").trim();
  }

  const seen = new Set<string>();
  const unique = paragraphs.filter((p) => {
    if (seen.has(p)) return false;
    seen.add(p);
    return true;
  });

  const result = unique.join("\n\n");
  return result.replace(/\n{3,}/g, "\n\n").trim();
}

function normalizeLimit(limit?: number) {
  if (!Number.isFinite(limit)) {
    return 10;
  }
  return Math.max(1, Math.floor(limit as number));
}

async function fetchUnprocessedPressReleases(db: Db, limit: number) {
  const response = await db
    .from("press_releases")
    .select("id,source,title,content,link,images,published_at")
    .in("status", ["collected", "embedded"])
    .order("published_at", { ascending: true })
    .limit(limit);

  if (response.error) {
    throw new Error(`Failed to fetch press releases: ${response.error.message}`);
  }

  return (response.data ?? []) as PressReleaseForArticleGeneration[];
}

async function savePassthroughArticle(
  db: Db,
  pressRelease: PressReleaseForArticleGeneration,
) {
  const insertResponse = await db.from("articles").insert({
    press_release_id: pressRelease.id,
    title: pressRelease.title,
    subtitle: null,
    body: contentToArticleBody(pressRelease.content),
    images: pressRelease.images,
    category: "press_release",
    source: pressRelease.source,
    source_url: pressRelease.link,
    status: "generated",
  });

  if (insertResponse.error) {
    throw new Error(`Failed to insert article: ${insertResponse.error.message}`);
  }
}

async function publishArticle(
  db: Db,
  pressRelease: PressReleaseForArticleGeneration,
) {
  await savePassthroughArticle(db, pressRelease);
}

async function markPressReleaseProcessed(db: Db, pressReleaseId: string) {
  const updateResponse = await db
    .from("press_releases")
    .update({
      status: "processed",
      processed_at: new Date().toISOString(),
    })
    .eq("id", pressReleaseId);

  if (updateResponse.error) {
    throw new Error(`Failed to update press_release status: ${updateResponse.error.message}`);
  }
}

export async function generateSingleArticle(
  pressReleaseId: string,
  client?: Db,
  options: Pick<BatchGenerateOptions, "verbose"> = {},
) {
  const db = client ?? (await getDb());

  const response = await db
    .from("press_releases")
    .select("id,source,title,content,link,images,published_at,status")
    .eq("id", pressReleaseId)
    .single();

  if (response.error || !response.data) {
    throw new Error("Press release not found");
  }

  const status = response.data.status as string;
  if (status !== "collected" && status !== "embedded") {
    throw new Error(`Press release status must be 'collected' or 'embedded' but got '${status}'`);
  }

  const pressRelease = response.data as PressReleaseForArticleGeneration;

  if (options.verbose) {
    console.log(`Creating article from press release: ${pressRelease.title}`);
  }

  await publishArticle(db, pressRelease);
  await markPressReleaseProcessed(db, pressRelease.id);

  return {
    pressRelease,
  };
}

export async function generateEmbeddedPressReleaseArticles(
  options: BatchGenerateOptions = {},
  client?: Db,
): Promise<BatchGenerateResult> {
  const db = client ?? (await getDb());
  const limit = normalizeLimit(options.limit);
  const queue = await fetchUnprocessedPressReleases(db, limit);

  let generated = 0;
  let failed = 0;

  for (const pressRelease of queue) {
    try {
      if (options.verbose) {
        console.log(`Creating article from press release: ${pressRelease.title}`);
      }

      await publishArticle(db, pressRelease);
      await markPressReleaseProcessed(db, pressRelease.id);
      generated += 1;
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "Unknown generation error";
      console.error(`Failed article generation ${pressRelease.id}: ${message}`);
    }
  }

  return {
    total: queue.length,
    generated,
    failed,
  };
}
