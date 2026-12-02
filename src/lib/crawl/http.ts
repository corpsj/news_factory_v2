const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_ATTEMPTS = 3;
const BASE_DELAY_MS = 1_000;

const DEFAULT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
  Referer: "https://www.google.com/",
};

export type HttpClientOptions = {
  timeoutMs?: number;
  attempts?: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
};

class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetry(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return false;
  if (error instanceof HttpStatusError) return error.status >= 500 || error.status === 429;
  return true;
}

function decodeText(buffer: ArrayBuffer, contentType: string | null): string {
  const charset = contentType?.match(/charset=["']?([\w-]+)/i)?.[1]?.toLowerCase();
  if (charset && charset !== "utf-8" && charset !== "utf8") {
    try {
      return new TextDecoder(charset).decode(buffer);
    } catch {
      // 알 수 없는 charset은 UTF-8로 처리한다.
    }
  }
  return new TextDecoder("utf-8").decode(buffer);
}

export function createHttpClient(clientOptions?: HttpClientOptions) {
  const timeoutMs = clientOptions?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = clientOptions?.attempts ?? DEFAULT_ATTEMPTS;
  const baseDelay = clientOptions?.baseDelayMs ?? BASE_DELAY_MS;
  const signal = clientOptions?.signal;

  async function request(
    url: string,
    headers: Record<string, string>,
    attempts: number,
  ): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (signal?.aborted) throw new Error("Crawl aborted: deadline exceeded");
      try {
        const timeout = AbortSignal.timeout(timeoutMs);
        const res = await fetch(url, {
          headers,
          redirect: "follow",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (res.status < 200 || res.status >= 400) {
          await res.body?.cancel();
          throw new HttpStatusError(res.status);
        }
        return res;
      } catch (error) {
        lastError = error;
        if (!shouldRetry(error, signal) || attempt === attempts - 1) break;
        await delay(baseDelay * 2 ** attempt);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Unknown error");
  }

  return {
    async fetchHtml(url: string, attempts = maxAttempts): Promise<string> {
      try {
        const res = await request(url, DEFAULT_HEADERS, attempts);
        return decodeText(await res.arrayBuffer(), res.headers.get("content-type"));
      } catch (error) {
        throw new Error(`Failed to fetch ${url}: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    },
    async fetchBinary(
      url: string,
      binaryOptions?: { referer?: string; attempts?: number },
    ): Promise<Uint8Array> {
      const headers: Record<string, string> = { ...DEFAULT_HEADERS, Accept: "image/*,*/*;q=0.8" };
      if (binaryOptions?.referer) headers["Referer"] = binaryOptions.referer;
      try {
        const res = await request(url, headers, binaryOptions?.attempts ?? maxAttempts);
        return new Uint8Array(await res.arrayBuffer());
      } catch (error) {
        throw new Error(
          `Failed to fetch binary ${url}: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
      }
    },
  };
}
