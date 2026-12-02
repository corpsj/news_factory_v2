import { getEnv } from "@/lib/cf/bindings";

export const dynamic = "force-dynamic";

/** R2에 저장된 보도 이미지를 내려준다. 키는 `<사이트>/<연월>/<origin_id>/<번호>.<확장자>` 이며 내용이 바뀌지 않으므로 오래 캐시한다. */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const key = path.join("/");
  if (!key || key.includes("..")) return new Response("Not found", { status: 404 });

  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const cacheKey = new Request(new URL(new URL(request.url).pathname, request.url).toString());
  const hit = await cache?.match(cacheKey);
  if (hit) return hit;

  const env = await getEnv();
  const object = await env.MEDIA.get(key);
  if (!object) return new Response("Not found", { status: 404 });

  const response = new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      ...(object.httpEtag ? { ETag: object.httpEtag } : {}),
    },
  });
  // 캐시에는 복제본을 저장한다(응답 본문은 한 번만 읽을 수 있다).
  if (cache) await cache.put(cacheKey, response.clone());
  return response;
}
