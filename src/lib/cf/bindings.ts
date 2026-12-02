import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  meta: { last_row_id?: number; changes?: number };
}

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1Result>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result[]>;
}

export interface R2ObjectLike {
  key: string;
  size: number;
  uploaded: Date;
  httpEtag?: string;
  httpMetadata?: { contentType?: string };
}

export interface R2BodyLike extends R2ObjectLike {
  body: ReadableStream;
}

export interface R2Like {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2BodyLike | null>;
  delete(keys: string | string[]): Promise<void>;
}

/** Cloudflare Images 바인딩의 사용하는 부분만 정의한다. */
export interface ImagesLike {
  info(stream: ReadableStream): Promise<{ format: string; width?: number; height?: number }>;
  input(stream: ReadableStream): {
    transform(options: { width?: number; height?: number; fit?: string }): {
      output(options: { format: string; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

export interface QueueLike<T = unknown> {
  send(message: T, options?: { contentType?: string }): Promise<void>;
  sendBatch(messages: { body: T }[]): Promise<void>;
}

export interface CrawlJob {
  siteId: string;
  maxPages?: number;
  limitPerSite?: number;
  dateRange?: { from: string; to: string };
}

/** wrangler.jsonc의 바인딩과 시크릿(.dev.vars) 이름. */
export interface Env {
  DB: D1Like;
  MEDIA: R2Like;
  IMAGES?: ImagesLike;
  CRAWL_QUEUE: QueueLike<CrawlJob>;
  AUTH_SECRET?: string;
  SITE_PASSWORD?: string;
  CRON_SECRET?: string;
  PUBLIC_BASE_URL?: string;
  ALLOW_INSECURE_TLS?: string;
}

export async function getEnv(): Promise<Env> {
  const { env } = await getCloudflareContext({ async: true });
  return env as unknown as Env;
}
