import type { R2Like } from "@/lib/cf/bindings";
import type { Db } from "@/lib/db";
import { QueryBuilder, type QueryResult, type QuerySpec } from "@/lib/db/query";

/**
 * Node(GitHub Actions·로컬)에서 배포된 앱의 인증된 API를 통해 D1·R2를 쓰는 어댑터.
 * 웹앱과 같은 질의 계층(QueryBuilder → executeD1)을 공유하고, 필요한 시크릿은 NF_URL·CRON_SECRET 두 개뿐이다.
 */
export function createRemote(baseUrl: string, secret: string): { db: Db; media: R2Like } {
  const base = baseUrl.replace(/\/$/, "");
  const headers = { Authorization: `Bearer ${secret}` };

  async function call(path: string, init: RequestInit, attempts = 6): Promise<Response> {
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await fetch(`${base}${path}`, { ...init, headers: { ...headers, ...init.headers } });
        if (res.status < 500 && res.status !== 429) return res;
        last = new Error(`HTTP ${res.status}`);
      } catch (e) {
        last = e;
      }
      await new Promise((r) => setTimeout(r, 3000 * (i + 1))); // 데이터 가져오기 같은 긴 작업 중 D1이 잠시 잠겨도 견디도록 넉넉히 기다린다
    }
    throw last instanceof Error ? last : new Error(String(last));
  }

  const TRANSIENT = /long-running import|database is locked|overloaded|try again/i;

  const execute = async (spec: QuerySpec): Promise<QueryResult> => {
    let result: QueryResult = { data: null, error: { message: "원격 DB 호출 실패" }, count: null };
    for (let i = 0; i < 6; i++) {
      const res = await call("/api/admin/db", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(spec),
      });
      if (!res.ok) {
        return { data: null, error: { message: `원격 DB 호출 실패: HTTP ${res.status}` }, count: null };
      }
      result = (await res.json()) as QueryResult;
      if (!result.error || !TRANSIENT.test(result.error.message)) return result;
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
    return result;
  };

  const media: R2Like = {
    async put(key, value, options) {
      const res = await call(`/api/admin/media/${key.split("/").map(encodeURIComponent).join("/")}`, {
        method: "PUT",
        headers: { "Content-Type": options?.httpMetadata?.contentType ?? "application/octet-stream" },
        body: value as BodyInit,
      });
      if (!res.ok) throw new Error(`이미지 업로드 실패 ${key}: HTTP ${res.status}`);
      return {};
    },
    async get() {
      throw new Error("지원하지 않습니다");
    },
    async delete() {
      throw new Error("지원하지 않습니다");
    },
  };

  return { db: { from: (table) => new QueryBuilder(execute, table) }, media };
}
