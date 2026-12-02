import { load } from "cheerio";
import { parseKoreanDate } from "@/lib/crawl/date";
import { extractAttachments, isNonContentImage, stripNoiseFromBody } from "@/lib/crawl/parsers/common";
import type { ParsedArticle, SiteParser } from "@/types/crawler";

type DamyangApiArticle = {
  dataSid?: number | string;
  dataTitle?: string;
  dataContent?: string;
  registerDate?: string;
  officeNm?: string;
  viewCount?: number;
};

type DamyangApiResponse = {
  RSLT_CD?: string;
  RSLT_DATA?: {
    boardContentsList?: DamyangApiArticle[] | null;
  };
};

type DamyangListParams = {
  boardId: string;
  domainId: string;
  contentsSid: string;
  menuCd: string;
};

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function decodeHtmlEntities(value: string): string {
  const $ = load(`<p>${value}</p>`);
  return $("p").text();
}

function toAbsoluteUrl(href: string | undefined, base: string): string | null {
  if (!href) {
    return null;
  }

  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

function extractRequiredParams(listUrl: string): DamyangListParams {
  const parsed = new URL(listUrl);
  const boardId = parsed.searchParams.get("boardId")?.trim();
  const domainId = parsed.searchParams.get("domainId")?.trim();
  const contentsSid = parsed.searchParams.get("contentsSid")?.trim();
  const menuCd = parsed.searchParams.get("menuCd")?.trim();

  if (!boardId || !domainId || !contentsSid || !menuCd) {
    throw new Error("Damyang listUrl is missing required board parameters");
  }

  return { boardId, domainId, contentsSid, menuCd };
}

function extractJSessionIdCookie(setCookieHeader: string[] | undefined): string {
  if (!setCookieHeader || setCookieHeader.length === 0) {
    throw new Error("Failed to obtain Set-Cookie header from damyang list page");
  }

  const cookie = setCookieHeader
    .map((entry) => entry.split(";")[0]?.trim())
    .find((entry) => entry?.startsWith("JSESSIONID="));

  if (!cookie) {
    throw new Error("Failed to obtain JSESSIONID cookie from damyang list page");
  }

  return cookie;
}

function extractImageUrlsFromHtml(contentHtml: string, baseUrl: string): string[] {
  const $ = load(contentHtml);
  const urls = new Set<string>();

  $("img").each((_, image) => {
    const src = $(image).attr("src");
    const abs = toAbsoluteUrl(src, baseUrl);
    if (abs && !isNonContentImage(abs, $(image).attr("alt"))) {
      urls.add(abs);
    }
  });

  return Array.from(urls);
}

function buildDetailUrl(baseOrigin: string, params: DamyangListParams, dataSid: string): string {
  const detailUrl = new URL("/board/detail", baseOrigin);
  detailUrl.searchParams.set("boardId", params.boardId);
  detailUrl.searchParams.set("domainId", params.domainId);
  detailUrl.searchParams.set("menuCd", params.menuCd);
  detailUrl.searchParams.set("contentsSid", params.contentsSid);
  detailUrl.searchParams.set("dataSid", dataSid);
  return detailUrl.toString();
}

export const parseDamyang: SiteParser = async (ctx) => {
  if (ctx.limit <= 0) {
    return [];
  }

  const listUrl = new URL(ctx.site.listUrl);
  const baseOrigin = listUrl.origin;
  const listParams = extractRequiredParams(ctx.site.listUrl);

  const baseHeaders: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
    Referer: ctx.site.listUrl,
  };

  const timeout = () => AbortSignal.timeout(25_000);
  const listResponse = await fetch(ctx.site.listUrl, {
    headers: {
      ...baseHeaders,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    redirect: "follow",
    signal: timeout(),
  });
  if (!listResponse.ok) throw new Error(`HTTP ${listResponse.status} ${ctx.site.listUrl}`);
  await listResponse.arrayBuffer();

  const jsessionCookie = extractJSessionIdCookie(listResponse.headers.getSetCookie());
  const ajaxUrl = new URL("/board/getContentsList", baseOrigin);
  const ajaxHeaders: Record<string, string> = {
    ...baseHeaders,
    Accept: "application/json",
    "X-Requested-With": "XMLHttpRequest",
    Cookie: jsessionCookie,
  };

  const callApi = async (params: Record<string, string | number | boolean>): Promise<DamyangApiResponse> => {
    const url = new URL(ajaxUrl);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetch(url, { headers: ajaxHeaders, signal: timeout() });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url.pathname}`);
    return (await res.json()) as DamyangApiResponse;
  };

  const baseParams = {
    boardId: listParams.boardId,
    domainId: listParams.domainId,
    contentsSid: listParams.contentsSid,
    menuCd: listParams.menuCd,
  };

  // 첫 호출은 서버 세션을 데우는 용도(기존 동작 유지)
  await callApi({ ...baseParams, pageIndex: 1, recordCountPerPage: 10 }).catch(() => undefined);

  const dataResponse = {
    data: await callApi({
      ...baseParams,
      pageIndex: 1,
      recordCountPerPage: ctx.limit,
      orderCondition: "",
      searchCondition: "",
      searchKeyword: "",
      getOfficeNm: true,
      ROW_CNT: ctx.limit,
      BEGIN_ROW_IDX: 1,
      CUR_PAGE_IDX: 1,
    }),
  };

  const boardContents = dataResponse.data.RSLT_DATA?.boardContentsList;
  if (!Array.isArray(boardContents) || boardContents.length === 0) {
    return [];
  }

  const articles: ParsedArticle[] = [];

  for (const item of boardContents) {
    if (articles.length >= ctx.limit) {
      break;
    }

    const sid = typeof item.dataSid === "number" ? String(item.dataSid) : item.dataSid?.trim();
    const rawTitle = item.dataTitle ?? "";
    const title = normalizeWhitespace(decodeHtmlEntities(rawTitle));

    if (!sid || !title) {
      continue;
    }

    const rawBody = item.dataContent?.trim() ?? "";
    const body = stripNoiseFromBody(rawBody);
    const date = parseKoreanDate((item.registerDate ?? "").trim());

    articles.push({
      originId: `damyang-${sid}`,
      source: ctx.site.name,
      title,
      body,
      imageUrls: extractImageUrlsFromHtml(rawBody, baseOrigin),
      attachmentUrls: extractAttachments(rawBody, baseOrigin),
      date,
      originalLink: buildDetailUrl(baseOrigin, listParams, sid),
    });
  }

  return articles;
};
